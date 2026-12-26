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
import { readClientNotes } from '../../lib/client-notes';
import { integrationRegistry } from '../integrations/core/integration.registry';
import { notificationService } from '../notifications/notification.service';
import { permissionForApproval } from '../posts/post-access';
import { portalEvents } from '../ops-portal/portal-events.service';
import { publishQueue } from '../publishing/publish.queue';
import {
  resolveAgencyApprovalTransition,
  resolvePortalApprovalTransition,
  type AgencyApprovalAction,
} from './approval-transitions';
import { isLateApproval, lateApprovalSlot } from './late-approval';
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
      media: true,
      integration: { select: { name: true, providerIdentifier: true } },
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

async function setGroupStep(
  organizationId: string,
  group: string,
  data: { approvalStep: SocialApprovalStep; error?: string | null }
) {
  await prisma.socialPost.updateMany({
    where: { organizationId, group, deletedAt: null },
    data: {
      approvalStep: data.approvalStep,
      ...(data.error !== undefined ? { error: data.error } : {}),
    },
  });
}

type DraftGroup = Awaited<ReturnType<typeof loadDraftGroup>>;

/** A client must never be asked to approve something the channel will refuse to publish. */
async function assertPublishable(organizationId: string, rows: DraftGroup['rows']) {
  const mediaIds = [
    ...new Set(rows.flatMap((row) => storedMedia(row.media).map((item) => item.id))),
  ];
  const media = mediaIds.length
    ? await prisma.socialMedia.findMany({
        where: { organizationId, id: { in: mediaIds }, deletedAt: null },
        select: { id: true, mimeType: true },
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
        `This post cannot go to the client yet. ${name}: the text is ${row.content.length} characters, the limit is ${limit}.`
      );
    }
  }
  const problem = groupPublishProblem(rows, new Map(media.map((row) => [row.id, row.mimeType])));
  if (problem) {
    throw new HttpError(400, `This post cannot go to the client yet. ${problem}`);
  }
}

/** New slot when the client approved after the planned time; null when the slot still stands. */
async function rescheduleIfLate(
  organizationId: string,
  group: string,
  rows: { publishDate: Date; integrationId: string }[]
): Promise<{ publishDate: Date; label: string } | null> {
  const now = new Date();
  const publishDate = rows[0].publishDate;
  if (!isLateApproval(publishDate, now)) return null;
  // The next runs are counted from this date, so moving it would move the whole series.
  const series = await prisma.socialRecurrence.count({
    where: { organizationId, group, active: true },
  });
  if (series > 0) return null;

  const [organization, queued] = await Promise.all([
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
  ]);
  const timeZone = resolveTimeZone(organization?.timeZone);
  const slot = lateApprovalSlot({
    publishDate,
    now,
    timeZone,
    queued: queued.map((row) => row.publishDate),
  });
  const label = slot.toLocaleString('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' });
  return { publishDate: slot, label };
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
    customerName: await clientName(session),
    decision,
    reason,
    group,
  });
}

async function notifyClientNote(session: PortalSession, group: string) {
  await notificationService.clientNote(session.organizationId, {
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
  /** Mint the one-time link sent to the client (e.g. by email/WhatsApp). Never store the raw token. */
  async generateMagicLink(approverId: string): Promise<string> {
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

    return `${getServerEnv().APP_URL}/api/approver/verify?token=${token}`;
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
      ({ payload } = await jwtVerify(token, SECRET, { issuer: ISSUER, audience: SESSION_AUDIENCE }));
    } catch {
      throw new HttpError(401, 'Invalid or expired session');
    }

    const approverId = payload.sub as string;
    const approver = await loadApprover(approverId);
    if (payload.ver !== approver.tokenVersion) {
      throw new HttpError(401, 'This session was revoked. Ask for a new magic link.');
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

  /**
   * Move a draft group to the client's approval queue. No session needed, so background jobs can
   * call it; callers check access and alert the client themselves (once per batch).
   */
  async submitToClient(organizationId: string, customerId: string, group: string): Promise<void> {
    const { rows } = await loadDraftGroup(organizationScope(organizationId, customerId), group);
    const next = resolveAgencyApprovalTransition(rows[0].approvalStep, 'submit_client');
    await assertPublishable(organizationId, rows);
    await setGroupStep(organizationId, group, {
      approvalStep: next.approvalStep,
      error: next.error ?? null,
    });
  },

  /**
   * Agency workflow actions. Requires `approve` on the post's client, except the first step.
   * - submit_internal: draft → INTERNAL (optional step; `draft` is enough)
   * - submit_client: draft / INTERNAL / REJECTED → CLIENT
   * - approve (at INTERNAL): → CLIENT
   * - reject (at INTERNAL or CLIENT): → REJECTED
   */
  async agencyAction(
    scope: ClientScope,
    group: string,
    action: ApprovalAction,
    reason?: string
  ): Promise<{ approvalStep: SocialApprovalStep }> {
    const { rows, customerId } = await loadDraftGroup(scope, group);
    await requireClient(customerId, permissionForApproval(action));

    const step = rows[0].approvalStep;
    const next = resolveAgencyApprovalTransition(step, action, reason);

    if (next.approvalStep === 'CLIENT') {
      await this.submitToClient(scope.organizationId, customerId, group);
    } else {
      await setGroupStep(scope.organizationId, group, {
        approvalStep: next.approvalStep,
        error: next.error ?? null,
      });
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
      },
    });

    if (next.approvalStep === 'INTERNAL' || next.approvalStep === 'CLIENT') {
      void notificationService
        .approvalNeeded(scope.organizationId, group, next.approvalStep)
        .catch((err) => console.error('[approvals] approval_needed notify failed', err));
    }

    if (next.approvalStep === 'CLIENT') {
      void import('../portal/portal-approval-alert.service')
        .then(({ portalApprovalAlertService }) =>
          portalApprovalAlertService.notifyClientApprovalNeeded(scope.organizationId, customerId)
        )
        .catch((err) => console.error('[approvals] client portal alert failed', err));
    }

    return { approvalStep: next.approvalStep };
  },

  /**
   * Client portal decide. Only posts at CLIENT step for this customer are visible / mutable.
   */
  async portalDecide(
    session: PortalSession,
    group: string,
    action: 'approve' | 'reject',
    reason?: string
  ): Promise<{ approvalStep: SocialApprovalStep; movedTo?: string }> {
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
      },
    });
    if (rows.length === 0) {
      throw new HttpError(404, 'Post not found or not waiting for client approval');
    }

    const next = resolvePortalApprovalTransition(action, reason);
    const moved =
      next.approvalStep === 'APPROVED'
        ? await rescheduleIfLate(session.organizationId, group, rows)
        : null;
    // Only from CLIENT, so a second click cannot queue a post again that is already going out.
    const decided = await prisma.socialPost.updateMany({
      where: {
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
    if (decided.count === 0) {
      throw new HttpError(409, 'This post was already decided');
    }

    if (reason?.trim()) {
      await appendClientNoteOnRoot(rows, session.approverId, reason.trim());
    }

    if (next.approvalStep === 'APPROVED') {
      await queueApprovedGroup(session.organizationId, group);
    }

    await logAudit({
      action: next.approvalStep === 'APPROVED' ? 'approval.client_approve' : 'approval.client_reject',
      targetType: 'post_group',
      targetId: group,
      metadata: {
        customerId: session.customerId,
        approverId: session.approverId,
        ...(next.approvalStep === 'REJECTED' ? { reason: next.error } : {}),
        ...(moved ? { movedTo: moved.publishDate.toISOString() } : {}),
      },
    });
    void notifyClientDecided(
      session,
      group,
      next.approvalStep === 'APPROVED' ? 'approved' : 'rejected',
      moved
        ? `Approved after its planned time, so it now goes out on ${moved.label}.`
        : (next.error ?? reason?.trim() ?? null)
    ).catch((err) => console.error('[approvals] client_decided notify failed', err));
    void portalEvents.postDecision({
      organizationId: session.organizationId,
      customerId: session.customerId,
      approverId: session.approverId,
      group,
      approved: next.approvalStep === 'APPROVED',
      comment: next.error,
    });
    return { approvalStep: next.approvalStep, ...(moved ? { movedTo: moved.label } : {}) };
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
      throw new HttpError(404, 'Post not found or not waiting for client approval');
    }

    const notes = await appendClientNoteOnRoot(rows, session.approverId, text);
    await logAudit({
      action: 'approval.client_note',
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

type PortalQueueRow = {
  id: string;
  parentPostId: string | null;
  settings: unknown;
};

async function appendClientNoteOnRoot(
  rows: PortalQueueRow[],
  approverId: string,
  text: string
): Promise<{ at: string; text: string }[]> {
  const root = rows.find((row) => row.parentPostId == null) ?? rows[0]!;
  const base =
    root.settings && typeof root.settings === 'object' && !Array.isArray(root.settings)
      ? { ...(root.settings as Record<string, unknown>) }
      : {};
  const existing = Array.isArray(base.clientNotes) ? [...base.clientNotes] : [];
  const entry = { at: new Date().toISOString(), text, approverId };
  existing.push(entry);
  base.clientNotes = existing;

  await prisma.socialPost.update({
    where: { id: root.id },
    data: { settings: base as Prisma.InputJsonValue },
  });

  return readClientNotes(base);
}
