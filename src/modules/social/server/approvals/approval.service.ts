import 'server-only';
import { Prisma, type SocialApprovalStep } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { getServerEnv } from '@/shared/lib/env';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { SignJWT, jwtVerify } from 'jose';
import { requireClient } from '@/shared/server/access';
import { organizationScope, scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { logAudit } from '@/shared/server/audit.service';
import { channelOptionMediaIds, readChannelOptions } from '../../config/channel-options';
import { hasHold, HOLD_MESSAGE } from '../../config/hold';
import {
  lastChangeRequest,
  noteWithSlide,
  readClientNotes,
  readSeriesDate,
  type ClientNote,
} from '../../lib/client-notes';
import { integrationRegistry } from '../integrations/core/integration.registry';
import { notificationService } from '../notifications/notification.service';
import { permissionForApproval } from '../posts/post-access';
import { portalEvents } from '../ops-portal/portal-events.service';
import { publishQueue } from '../publishing/publish.queue';
import { videoSeconds } from '../media/video-length';
import { getStorage } from '../storage/storage.factory';
import {
  resolveAgencyApprovalTransition,
  resolvePortalApprovalTransition,
  type AgencyApprovalAction,
  type AgencyApprovalResult,
} from './approval-transitions';
import { alertClient, assertActiveLogin } from './client-approval';
import { assertClientSession } from './client-session';
import { isLateApproval, lateApprovalSlot } from './late-approval';
import { postVersion } from './post-version';
import { groupPublishProblem, storedMedia } from './publishable';

/**
 * Two distinct, non-interchangeable token kinds, both signed with SESSION_SECRET but tagged
 * with a different `aud` so one can never be accepted in place of the other (see PODO_SOCIAL_CLIENT_PLAN.md,
 * section 8.2, problems C4/C5/C6):
 *
 * - "approver-link": the one-time magic link sent to the client. Short-lived (72h), carries the
 *   approver's `tokenVersion` at mint time, and is consumed (tokenVersion bumped) on first verify —
 *   so it can never be replayed, and generating a new link invalidates any outstanding one.
 * - "approver-session": the renewable browser session minted the moment a link is redeemed.
 *   Short-lived (12h); re-checked against the database on every use, so deleting the approver
 *   stops it immediately even if the cookie hasn't expired yet.
 */
const LINK_AUDIENCE = 'podo-social:approver-link';
const SESSION_AUDIENCE = 'podo-social:approver-session';
const ISSUER = 'podo-social';

const SECRET = new TextEncoder().encode(getServerEnv().SESSION_SECRET);

export type ApprovalAction = AgencyApprovalAction;

export interface PortalSession {
  approverId: string;
  organizationId: string;
  customerId: string;
  /** True until the client replaces an agency-generated password. */
  mustChangePassword: boolean;
  /** Agency "Login as client" — skip forced password change; still scoped to this client. */
  agencyPreview?: boolean;
}

/** Session JWT lifetime. Magic links stay short; password login can opt into longer. */
export type PortalSessionTtl = '12h' | '7d' | '30d';

const SESSION_TTL_SECONDS: Record<PortalSessionTtl, number> = {
  '12h': 12 * 60 * 60,
  '7d': 7 * 24 * 60 * 60,
  '30d': 30 * 24 * 60 * 60,
};

export function portalSessionMaxAge(ttl: PortalSessionTtl): number {
  return SESSION_TTL_SECONDS[ttl];
}

function toPortalSession(approver: {
  id: string;
  organizationId: string;
  customerId: string;
  mustChangePassword: boolean;
  disabledAt: Date | null;
}): PortalSession {
  if (approver.disabledAt) {
    throw new HttpError(401, 'This login has been disabled. Contact your agency.');
  }
  return {
    approverId: approver.id,
    organizationId: approver.organizationId,
    customerId: approver.customerId,
    mustChangePassword: approver.mustChangePassword,
  };
}

async function loadApprover(approverId: string) {
  const approver = await prisma.clientApprover.findUnique({ where: { id: approverId } });
  if (!approver) {
    // Covers "removed approver's link/session stop working immediately": once the row is gone,
    // no token for it verifies, regardless of its own expiry.
    throw new HttpError(401, 'This approver no longer has access');
  }
  if (approver.disabledAt) {
    throw new HttpError(401, 'This login has been disabled. Contact your agency.');
  }
  return approver;
}

async function loadDraftGroup(scope: ClientScope, group: string) {
  const rows = await prisma.socialPost.findMany({
    where: { ...scopeWhere(scope), group, deletedAt: null },
    select: {
      id: true,
      group: true,
      state: true,
      approvalStep: true,
      customerId: true,
      parentPostId: true,
      publishDate: true,
      integrationId: true,
      content: true,
      firstComment: true,
      media: true,
      settings: true,
      integration: {
        select: { name: true, providerIdentifier: true, disabled: true, refreshNeeded: true },
      },
    },
  });
  if (rows.length === 0) {
    throw new HttpError(404, 'Post not found');
  }
  if (rows.some((row) => row.state !== 'DRAFT')) {
    throw new HttpError(400, 'Only drafts can enter the approval workflow');
  }
  const customerId = rows[0].customerId;
  if (!customerId || rows.some((row) => row.customerId !== customerId)) {
    throw new HttpError(400, 'Post must belong to a single client before approval');
  }
  return { rows, customerId };
}

type StepRow = { id: string; approvalStep: SocialApprovalStep | null };

/**
 * Moves the rows that were read, and only while they are still where they were read: an edit makes
 * new rows, which nobody checked, and of two people who press at the same moment only the first
 * moves the post. False when nothing moved.
 */
async function moveGroup(
  db: Pick<Prisma.TransactionClient, 'socialPost'>,
  organizationId: string,
  group: string,
  rows: readonly StepRow[],
  data: { approvalStep: SocialApprovalStep; error?: string | null }
): Promise<boolean> {
  const { count } = await db.socialPost.updateMany({
    where: {
      id: { in: rows.map((row) => row.id) },
      organizationId,
      group,
      deletedAt: null,
      state: 'DRAFT',
      OR: [...new Set(rows.map((row) => row.approvalStep))].map((approvalStep) => ({
        approvalStep,
      })),
    },
    data: { approvalStep: data.approvalStep, error: data.error ?? null },
  });
  return count > 0;
}

async function setGroupStep(
  organizationId: string,
  group: string,
  rows: readonly StepRow[],
  data: { approvalStep: SocialApprovalStep; error?: string | null }
) {
  if (!(await moveGroup(prisma, organizationId, group, rows, data))) {
    throw new HttpError(409, 'This post was already decided');
  }
}

type DraftGroup = Awaited<ReturnType<typeof loadDraftGroup>>;

/** The composer knows the length of a video from the browser; here it is read from the file. */
async function storedVideoSeconds(key: string, fileSize: number): Promise<number | undefined> {
  try {
    const storage = getStorage();
    const seconds = await videoSeconds(
      (start, length) => storage.readRange(key, start, length),
      fileSize
    );
    return seconds ?? undefined;
  } catch (error) {
    console.error(`[approvals] could not read the length of video ${key}`, error);
    return undefined;
  }
}

/**
 * Nobody approves something the channel will refuse to publish. `refusal` is the first sentence
 * of the error, e.g. "This post cannot go to the client yet."
 */
async function assertPublishable(
  organizationId: string,
  rows: DraftGroup['rows'],
  refusal: string
) {
  if (hasHold(rows)) throw new HttpError(400, `${refusal} ${HOLD_MESSAGE}.`);
  const mediaIds = [
    ...new Set(
      rows.flatMap((row) => [
        ...storedMedia(row.media).map((item) => item.id),
        ...channelOptionMediaIds(readChannelOptions(row.settings)),
      ])
    ),
  ];
  const media = mediaIds.length
    ? await prisma.socialMedia.findMany({
        where: { organizationId, id: { in: mediaIds }, deletedAt: null },
        select: {
          id: true,
          name: true,
          type: true,
          mimeType: true,
          width: true,
          height: true,
          fileSize: true,
        },
      })
    : [];
  if (media.length !== mediaIds.length) {
    throw new HttpError(400, 'Some attached media files no longer exist. Attach them again first.');
  }
  for (const row of rows) {
    const { name, providerIdentifier } = row.integration;
    const limit = integrationRegistry.get(providerIdentifier)?.maxLength();
    if (limit && row.content.length > limit) {
      throw new HttpError(
        400,
        `${refusal} ${name}: the text is ${row.content.length} characters, the limit is ${limit}.`
      );
    }
  }
  const files = await Promise.all(
    media.map(async ({ name, type, ...file }) => ({
      ...file,
      durationSeconds: type === 'VIDEO' ? await storedVideoSeconds(name, file.fileSize) : undefined,
    }))
  );
  const problem = groupPublishProblem(rows, new Map(files.map((file) => [file.id, file])));
  if (problem) {
    throw new HttpError(400, `${refusal} ${problem}`);
  }
}

/** New slot when the yes came after the planned time; null when the slot still stands. */
async function rescheduleIfLate(
  organizationId: string,
  group: string,
  rows: { publishDate: Date; integrationId: string }[]
): Promise<{ publishDate: Date; label: string; repeats: boolean } | null> {
  const now = new Date();
  const publishDate = rows[0].publishDate;
  if (!isLateApproval(publishDate, now)) return null;

  const [organization, queued, series] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: { timeZone: true },
    }),
    prisma.socialPost.findMany({
      where: {
        organizationId,
        integrationId: { in: [...new Set(rows.map((row) => row.integrationId))] },
        group: { not: group },
        state: 'QUEUE',
        deletedAt: null,
        parentPostId: null,
        publishDate: { gte: now },
      },
      select: { publishDate: true },
    }),
    prisma.socialRecurrence.count({ where: { organizationId, group, active: true } }),
  ]);
  const timeZone = resolveTimeZone(organization?.timeZone);
  const slot = lateApprovalSlot({
    publishDate,
    now,
    timeZone,
    queued: queued.map((row) => row.publishDate),
  });
  const label = slot.toLocaleString('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' });
  return { publishDate: slot, label, repeats: series > 0 };
}

/**
 * Only this run of a repeating post was moved: the next ones are counted from its planned date,
 * so a weekly Monday post stays a Monday post.
 */
async function keepSeriesDate(
  rows: { id: string; parentPostId: string | null; publishDate: Date; settings: unknown }[]
) {
  for (const row of rows.filter((item) => !item.parentPostId)) {
    const seriesDate = (readSeriesDate(row.settings) ?? row.publishDate).toISOString();
    row.settings = { ...settingsObject(row.settings), seriesDate };
    await prisma.socialPost.update({
      where: { id: row.id },
      data: { settings: row.settings as Prisma.InputJsonValue },
    });
  }
}

/** Once a post is approved, the changes the client asked for before are done. */
async function settleChangeRequests(rows: { id: string; settings: unknown }[]) {
  for (const row of rows) {
    if (!lastChangeRequest(readClientNotes(row.settings))) continue;
    const settings = settingsObject(row.settings);
    settings.clientNotes = (settings.clientNotes as { kind?: string }[]).map((note) =>
      note?.kind === 'change' ? { ...note, kind: 'answered' } : note
    );
    row.settings = settings;
    await prisma.socialPost.update({
      where: { id: row.id },
      data: { settings: settings as Prisma.InputJsonValue },
    });
  }
}

/**
 * "Login as client" is for looking. While the client approves posts, their yes has to be their own.
 */
export async function assertOwnYes(session: PortalSession): Promise<void> {
  if (!session.agencyPreview) return;
  const customer = await prisma.socialCustomer.findFirst({
    where: { id: session.customerId, organizationId: session.organizationId },
    select: { clientApprovalSince: true },
  });
  if (customer?.clientApprovalSince) {
    throw new HttpError(403, 'You are viewing the portal as the client. Only they can approve.');
  }
}

/** Why the client cannot answer this post any more: the agency took it back, or it has its yes. */
async function noLongerWaiting(session: PortalSession, group: string): Promise<HttpError> {
  const post = await prisma.socialPost.findFirst({
    where: {
      organizationId: session.organizationId,
      customerId: session.customerId,
      group,
      deletedAt: null,
    },
    select: { approvalStep: true },
  });
  if (!post) return new HttpError(409, 'The team took this post back. You have nothing to do.');
  return new HttpError(
    409,
    post.approvalStep === 'APPROVED'
      ? 'This post is already approved.'
      : 'The team is changing this post. You will see it here again when they send it to you.'
  );
}

/** The agency's own yes when the client does not approve posts: schedules the draft. */
async function scheduleReviewed(
  organizationId: string,
  customerId: string,
  group: string,
  rows: DraftGroup['rows']
): Promise<{ publishDate: Date; label: string | null }> {
  const refusal = 'This post cannot be scheduled yet.';
  for (const { integration } of rows) {
    if (integration.disabled)
      throw new HttpError(400, `${refusal} ${integration.name} is disabled.`);
    if (integration.refreshNeeded) {
      throw new HttpError(400, `${refusal} ${integration.name} must be reconnected first.`);
    }
  }
  await assertPublishable(organizationId, rows, refusal);
  const moved = await rescheduleIfLate(organizationId, group, rows);
  // Only the rows that were read, and only while they are still in review: it cannot be queued
  // twice, after a decision, or with a text somebody saved in the meantime.
  const decided = await prisma.socialPost.updateMany({
    where: {
      id: { in: rows.map((row) => row.id) },
      organizationId,
      customerId,
      group,
      deletedAt: null,
      state: 'DRAFT',
      approvalStep: { in: ['INTERNAL', 'CLIENT'] },
    },
    data: {
      approvalStep: 'APPROVED',
      state: 'QUEUE',
      error: null,
      ...(moved ? { publishDate: moved.publishDate } : {}),
    },
  });
  if (decided.count === 0) throw new HttpError(409, 'This post was already decided');
  if (moved?.repeats) await keepSeriesDate(rows);
  await settleChangeRequests(rows);
  await queueApprovedGroup(organizationId, group);
  return { publishDate: moved?.publishDate ?? rows[0].publishDate, label: moved?.label ?? null };
}

async function clientName(session: PortalSession): Promise<string> {
  const customer = await prisma.socialCustomer.findFirst({
    where: { id: session.customerId, organizationId: session.organizationId },
    select: { name: true },
  });
  return customer?.name ?? 'Client';
}

async function notifyClientDecided(
  session: PortalSession,
  group: string,
  decision: 'approved' | 'rejected',
  reason: string | null
) {
  await notificationService.clientDecided(session.organizationId, {
    customerId: session.customerId,
    customerName: await clientName(session),
    decision,
    reason,
    group,
  });
}

async function notifyClientNote(session: PortalSession, group: string) {
  await notificationService.clientNote(session.organizationId, {
    customerId: session.customerId,
    customerName: await clientName(session),
    group,
  });
}

async function queueApprovedGroup(organizationId: string, group: string) {
  const roots = await prisma.socialPost.findMany({
    where: {
      organizationId,
      group,
      deletedAt: null,
      parentPostId: null,
      state: 'QUEUE',
    },
    select: { id: true, publishDate: true },
  });
  try {
    await publishQueue.schedule(
      roots.map((row) => ({ postId: row.id, publishDate: row.publishDate, runAt: row.publishDate }))
    );
  } catch (error) {
    console.error(`[social] could not queue approved post group ${group}`, error);
  }
}

export const approvalService = {
  /**
   * Mint the one-time link sent to the client (e.g. by email/WhatsApp). Never store the raw token.
   * `openCalendar`: signing in lands on the posts that wait for them instead of the first tab.
   */
  async generateMagicLink(
    approverId: string,
    { openCalendar = false }: { openCalendar?: boolean } = {}
  ): Promise<string> {
    const approver = await loadApprover(approverId);

    const token = await new SignJWT({
      sub: approver.id,
      org: approver.organizationId,
      cust: approver.customerId,
      ver: approver.tokenVersion,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setIssuer(ISSUER)
      .setAudience(LINK_AUDIENCE)
      .setExpirationTime('72h')
      .sign(SECRET);

    return `${getServerEnv().APP_URL}/api/approver/verify?token=${token}${openCalendar ? '&open=calendar' : ''}`;
  },

  /**
   * Verify and CONSUME a one-time magic link. Call this exactly once, from the verify route,
   * then immediately mint a session with `createPortalSession`. Throws on an invalid, expired,
   * already-used or revoked link.
   */
  async verifyApproverLink(token: string): Promise<PortalSession> {
    let payload;
    try {
      ({ payload } = await jwtVerify(token, SECRET, { issuer: ISSUER, audience: LINK_AUDIENCE }));
    } catch {
      throw new HttpError(401, 'Invalid or expired magic link');
    }

    const approverId = payload.sub as string;
    const approver = await loadApprover(approverId);

    if (payload.ver !== approver.tokenVersion) {
      // Either already used, or a newer link was generated since (which also bumps tokenVersion).
      throw new HttpError(401, 'This magic link has already been used. Ask for a new one.');
    }

    // Atomically consume it: any copy of this exact link now fails the version check above.
    await prisma.clientApprover.update({
      where: { id: approver.id },
      data: { tokenVersion: { increment: 1 }, lastSeenAt: new Date() },
    });

    return toPortalSession(approver);
  },

  /** Mint a renewable portal session after a magic link, password login, or agency preview. */
  async createPortalSession(
    session: Pick<PortalSession, 'approverId' | 'organizationId' | 'customerId'>,
    ttl: PortalSessionTtl = '12h',
    opts?: { agencyPreview?: boolean }
  ): Promise<string> {
    const approver = await loadApprover(session.approverId);
    return new SignJWT({
      sub: session.approverId,
      org: session.organizationId,
      cust: session.customerId,
      ver: approver.tokenVersion,
      ...(opts?.agencyPreview ? { ap: true } : {}),
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setIssuer(ISSUER)
      .setAudience(SESSION_AUDIENCE)
      .setExpirationTime(ttl)
      .sign(SECRET);
  },

  /** Verify a portal session cookie. Re-checks the approver still exists, and that they have not
   *  since been revoked, on every call. */
  async verifyPortalSession(token: string): Promise<PortalSession> {
    let payload;
    try {
      ({ payload } = await jwtVerify(token, SECRET, {
        issuer: ISSUER,
        audience: SESSION_AUDIENCE,
      }));
    } catch {
      throw new HttpError(401, 'Please sign in again.');
    }

    const approverId = payload.sub as string;
    const approver = await loadApprover(approverId);
    if (payload.ver !== approver.tokenVersion) {
      throw new HttpError(401, 'Please sign in again.');
    }
    return {
      ...toPortalSession(approver),
      ...(payload.ap === true ? { agencyPreview: true } : {}),
    };
  },

  /** Revoke every outstanding link and session for an approver immediately (e.g. when removing
   *  them from a client, without waiting for their session to expire). */
  async revokeApprover(approverId: string): Promise<void> {
    await prisma.clientApprover.update({
      where: { id: approverId },
      data: { tokenVersion: { increment: 1 } },
    });
  },

  /** Throws the reason why a draft group cannot go to the client. Changes nothing. */
  async checkSubmitToClient(organizationId: string, customerId: string, group: string) {
    const { rows } = await loadDraftGroup(organizationScope(organizationId, customerId), group);
    const next = resolveAgencyApprovalTransition(rows[0].approvalStep, 'submit_client');
    await assertPublishable(organizationId, rows, 'This post cannot go to the client yet.');
    return { rows, next };
  },

  /**
   * Move a draft group to the client's approval queue. No session needed, so background jobs can
   * call it; callers check access and alert the client themselves (once per batch).
   */
  async submitToClient(organizationId: string, customerId: string, group: string): Promise<void> {
    const { rows, next } = await this.checkSubmitToClient(organizationId, customerId, group);
    await setGroupStep(organizationId, group, rows, next);
  },

  /**
   * Several posts that passed `checkSubmitToClient`, as one step: when two people press at the same
   * moment, the second waits for the first and then finds nothing left to send, so the client is not
   * told twice. Gives back the posts that moved.
   */
  async submitManyToClient(
    organizationId: string,
    checked: readonly { group: string; rows: readonly StepRow[]; next: AgencyApprovalResult }[]
  ): Promise<Set<string>> {
    // Always in the same order, so that two batches wait for each other and do not block each other.
    const inOrder = [...checked].sort((a, b) => (a.group < b.group ? -1 : 1));
    return prisma.$transaction(
      async (tx) => {
        const moved = new Set<string>();
        for (const { group, rows, next } of inOrder) {
          if (await moveGroup(tx, organizationId, group, rows, next)) moved.add(group);
        }
        return moved;
      },
      { timeout: 20_000 }
    );
  },

  /**
   * Agency workflow actions. Requires `approve` on the post's client, except the first step.
   * - submit_internal: draft → INTERNAL (optional step; `draft` is enough)
   * - submit_client: draft / INTERNAL / REJECTED → CLIENT
   * - approve (at INTERNAL): → CLIENT when the client approves posts, else scheduled at its time
   * - reject (at INTERNAL or CLIENT): → REJECTED
   */
  async agencyAction(
    scope: ClientScope,
    group: string,
    action: ApprovalAction,
    reason?: string
  ): Promise<{ approvalStep: SocialApprovalStep; publishDate?: string; movedTo?: string }> {
    const { rows, customerId } = await loadDraftGroup(scope, group);
    const access = await requireClient(customerId, permissionForApproval(action));

    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId: scope.organizationId },
      select: { id: true, name: true, clientApprovalSince: true },
    });
    if (!customer) throw new HttpError(404, 'Client not found');

    const step = rows[0].approvalStep;
    const next = resolveAgencyApprovalTransition(step, action, reason, {
      clientApproves: customer.clientApprovalSince !== null,
    });
    // This yes puts the post in the queue, so it needs the same permission as the composer.
    if (next.state === 'QUEUE' && !access.can('publish', customerId)) {
      throw new HttpError(
        403,
        `You can review posts of ${customer.name}, but not schedule them. Ask someone who may publish for this client to approve it.`
      );
    }
    const changeRequest = lastChangeRequest(rows.flatMap((row) => readClientNotes(row.settings)));

    let scheduled: Awaited<ReturnType<typeof scheduleReviewed>> | null = null;
    if (next.state === 'QUEUE') {
      scheduled = await scheduleReviewed(scope.organizationId, customerId, group, rows);
    } else if (next.approvalStep === 'CLIENT') {
      await assertActiveLogin(scope.organizationId, customer);
      await this.submitToClient(scope.organizationId, customerId, group);
    } else {
      await setGroupStep(scope.organizationId, group, rows, next);
    }

    const auditAction =
      action === 'approve'
        ? 'approval.internal_approve'
        : action === 'reject'
          ? 'approval.reject'
          : `approval.${action}`;
    await logAudit({
      action: auditAction,
      targetType: 'post_group',
      targetId: group,
      metadata: {
        customerId,
        ...(action === 'reject' ? { reason: next.error, fromStep: step } : {}),
        ...(scheduled ? { scheduledFor: scheduled.publishDate.toISOString(), fromStep: step } : {}),
        // A new version of a post the client sent back before.
        ...(next.approvalStep === 'CLIENT' && changeRequest
          ? { newVersion: true, clientAskedFor: changeRequest.text }
          : {}),
      },
    });

    if (next.approvalStep === 'INTERNAL' || next.approvalStep === 'CLIENT') {
      void notificationService
        .approvalNeeded(scope.organizationId, customerId, group, next.approvalStep, access.user.id)
        .catch((err) => console.error('[approvals] approval_needed notify failed', err));
    }

    if (next.approvalStep === 'CLIENT') {
      alertClient(scope.organizationId, customerId);
    }

    return {
      approvalStep: next.approvalStep,
      ...(scheduled ? { publishDate: scheduled.publishDate.toISOString() } : {}),
      ...(scheduled?.label ? { movedTo: scheduled.label } : {}),
    };
  },

  /**
   * Client portal decide. Only posts at CLIENT step for this customer are visible / mutable.
   * A yes needs `version`, the fingerprint of what the client was looking at.
   */
  async portalDecide(
    session: PortalSession,
    group: string,
    action: 'approve' | 'reject',
    reason?: string,
    {
      version,
      slide,
      notifyTeam = true,
    }: {
      version?: string;
      /** With "reject": the slide of a carousel the change is about, counted from 1. */
      slide?: number;
      /** Off when the caller tells the team once for a whole batch. */
      notifyTeam?: boolean;
    } = {}
  ): Promise<{ approvalStep: SocialApprovalStep; publishDate?: string; movedTo?: string }> {
    if (action === 'approve') await assertOwnYes(session);
    else assertClientSession(session, 'Only they can ask for a change.');
    const rows = await prisma.socialPost.findMany({
      where: {
        organizationId: session.organizationId,
        customerId: session.customerId,
        group,
        deletedAt: null,
        state: 'DRAFT',
        approvalStep: 'CLIENT',
      },
      select: {
        id: true,
        parentPostId: true,
        publishDate: true,
        settings: true,
        integrationId: true,
        content: true,
        firstComment: true,
        media: true,
      },
    });
    if (rows.length === 0) {
      throw await noLongerWaiting(session, group);
    }
    if (action === 'approve' && version !== postVersion(rows)) {
      throw new HttpError(412, 'This post was changed, please look again');
    }
    if (action === 'approve' && hasHold(rows)) {
      throw new HttpError(
        409,
        'The team still has to finish this post. You can approve it after that.'
      );
    }

    if (slide && !rows.some((row) => slide <= storedMedia(row.media).length)) {
      throw new HttpError(400, `This post has no slide ${slide}. Please look at it again.`);
    }

    const next = resolvePortalApprovalTransition(action, reason);
    const moved =
      next.approvalStep === 'APPROVED'
        ? await rescheduleIfLate(session.organizationId, group, rows)
        : null;
    // Only from CLIENT, so a second click cannot queue a post again that is already going out, and
    // only the rows that were read: an edit makes new rows, which this yes is not about.
    const decided = await prisma.socialPost.updateMany({
      where: {
        id: { in: rows.map((row) => row.id) },
        organizationId: session.organizationId,
        customerId: session.customerId,
        group,
        deletedAt: null,
        state: 'DRAFT',
        approvalStep: 'CLIENT',
      },
      data: {
        approvalStep: next.approvalStep,
        error: next.error ?? null,
        ...(next.state ? { state: next.state } : {}),
        ...(moved ? { publishDate: moved.publishDate } : {}),
      },
    });
    if (decided.count === 0) throw await noLongerWaiting(session, group);

    if (moved?.repeats) await keepSeriesDate(rows);
    if (next.approvalStep === 'APPROVED') await settleChangeRequests(rows);
    if (reason?.trim()) {
      await appendClientNoteOnRoot(
        rows,
        session.approverId,
        reason.trim(),
        next.approvalStep === 'REJECTED'
          ? {
              kind: 'change',
              ...(slide ? { slide } : {}),
              plannedFor: rows[0].publishDate.toISOString(),
            }
          : {}
      );
    }
    const answer = next.error ? noteWithSlide(next.error, slide) : next.error;

    if (next.approvalStep === 'APPROVED') {
      await queueApprovedGroup(session.organizationId, group);
    }

    await logAudit({
      action:
        next.approvalStep === 'APPROVED' ? 'approval.client_approve' : 'approval.client_reject',
      organizationId: session.organizationId,
      targetType: 'post_group',
      targetId: group,
      metadata: {
        customerId: session.customerId,
        approverId: session.approverId,
        ...(next.approvalStep === 'REJECTED' ? { reason: next.error } : {}),
        ...(moved ? { movedTo: moved.publishDate.toISOString() } : {}),
      },
    });
    if (notifyTeam) {
      void notifyClientDecided(
        session,
        group,
        next.approvalStep === 'APPROVED' ? 'approved' : 'rejected',
        moved
          ? `Approved after its planned time, so it now goes out on ${moved.label}.`
          : (slide && answer) || reason?.trim() || null
      ).catch((err) => console.error('[approvals] client_decided notify failed', err));
    }
    void portalEvents.postDecision({
      organizationId: session.organizationId,
      customerId: session.customerId,
      approverId: session.approverId,
      group,
      approved: next.approvalStep === 'APPROVED',
      comment: answer,
    });
    return {
      approvalStep: next.approvalStep,
      ...(next.approvalStep === 'APPROVED'
        ? { publishDate: (moved?.publishDate ?? rows[0].publishDate).toISOString() }
        : {}),
      ...(moved ? { movedTo: moved.label } : {}),
    };
  },

  /**
   * The client approves several posts at once. One after another: a late post takes the next free
   * day, and the one after it has to see that day as taken. A post that fails does not stop the rest.
   */
  async portalApproveMany(
    session: PortalSession,
    posts: readonly { group: string; version: string }[]
  ): Promise<{ results: ApproveManyResult[] }> {
    const unique = [...new Map(posts.map((post) => [post.group, post])).values()];
    const results: ApproveManyResult[] = [];
    for (const { group, version } of unique) {
      try {
        const { publishDate } = await this.portalDecide(session, group, 'approve', undefined, {
          version,
          notifyTeam: unique.length === 1,
        });
        results.push({ group, ok: true, publishDate });
      } catch (error) {
        if (!(error instanceof HttpError)) console.error('[approvals] approve-many failed', error);
        results.push({
          group,
          ok: false,
          error: error instanceof HttpError ? error.message : 'Could not approve this post',
        });
      }
    }

    const approved = results.filter((result) => result.ok).length;
    if (unique.length > 1 && approved > 0) {
      void clientName(session)
        .then((customerName) =>
          notificationService.clientApprovedMany(session.organizationId, {
            customerId: session.customerId,
            customerName,
            approved,
          })
        )
        .catch((err) => console.error('[approvals] client_decided notify failed', err));
    }
    return { results };
  },

  /**
   * Client leaves a note on a draft without changing approval status (Phase 5).
   * Scoped to session org + customer + CLIENT step only.
   */
  async portalAddNote(
    session: PortalSession,
    group: string,
    note: string
  ): Promise<{ notes: { at: string; text: string }[] }> {
    assertClientSession(session, 'Only they can leave a note.');
    const text = note.trim();
    if (text.length < 2) throw new HttpError(400, 'Write a short note');
    if (text.length > 2000) throw new HttpError(400, 'Keep notes under 2000 characters');

    const rows = await prisma.socialPost.findMany({
      where: {
        organizationId: session.organizationId,
        customerId: session.customerId,
        group,
        deletedAt: null,
        state: 'DRAFT',
        approvalStep: 'CLIENT',
      },
      select: { id: true, parentPostId: true, settings: true },
    });
    if (rows.length === 0) {
      throw await noLongerWaiting(session, group);
    }

    const notes = await appendClientNoteOnRoot(rows, session.approverId, text);
    await logAudit({
      action: 'approval.client_note',
      organizationId: session.organizationId,
      targetType: 'post_group',
      targetId: group,
      metadata: { customerId: session.customerId, approverId: session.approverId },
    });
    void notifyClientNote(session, group).catch((err) =>
      console.error('[approvals] client_note notify failed', err)
    );
    return { notes };
  },

  /** Posts waiting on the magic-link portal for this client (CLIENT step only). */
  async listPortalQueue(session: PortalSession) {
    return prisma.socialPost.findMany({
      where: {
        organizationId: session.organizationId,
        customerId: session.customerId,
        state: 'DRAFT',
        approvalStep: 'CLIENT',
        deletedAt: null,
        parentPostId: null,
      },
      include: { integration: true },
      orderBy: { publishDate: 'asc' },
    });
  },
};

export interface ApproveManyResult {
  group: string;
  ok: boolean;
  publishDate?: string;
  error?: string;
}

function settingsObject(settings: unknown): Record<string, unknown> {
  return settings && typeof settings === 'object' && !Array.isArray(settings)
    ? { ...(settings as Record<string, unknown>) }
    : {};
}

type PortalQueueRow = {
  id: string;
  parentPostId: string | null;
  settings: unknown;
};

async function appendClientNoteOnRoot(
  rows: PortalQueueRow[],
  approverId: string,
  text: string,
  extra: Pick<ClientNote, 'kind' | 'slide' | 'plannedFor'> = {}
): Promise<ClientNote[]> {
  const root = rows.find((row) => row.parentPostId == null) ?? rows[0]!;
  const base = settingsObject(root.settings);
  const existing = Array.isArray(base.clientNotes) ? [...base.clientNotes] : [];
  const entry = { at: new Date().toISOString(), text, approverId, ...extra };
  existing.push(entry);
  base.clientNotes = existing;

  await prisma.socialPost.update({
    where: { id: root.id },
    data: { settings: base as Prisma.InputJsonValue },
  });

  return readClientNotes(base);
}
