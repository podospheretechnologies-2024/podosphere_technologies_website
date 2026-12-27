import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { getServerEnv } from '@/shared/lib/env';
import { sendNotificationEmail } from '@/shared/server/mailer';
import { CHAT_ALERT_MINUTES } from '../../config/client-chat';
import {
  NOTIFICATION_TYPE_LABELS,
  clientChatLink,
  clientLink,
  clientRequestsLink,
  type SocialNotificationType,
} from '../../config/notifications';
import { providerLabel } from '../../lib/portal-calendar';
import { mayBeLive } from '../../lib/publish-error';
import type { BellClients } from './bell-clients';
import { aboutClient, describePost } from './post-reference';

const LIST_LIMIT = 30;
const DEDUPE_HOURS = 24;
const ADS_LINK = '/dashboard/social/ads';

export type CreateNotificationInput = {
  organizationId: string;
  type: SocialNotificationType;
  content: string;
  link?: string | null;
  /** The client it is about. Without one, only owners and admins see it. */
  customerId?: string | null;
  /** When true (default), email OWNER/ADMIN if RESEND_API_KEY is set. Soft-fails. */
  email?: boolean;
  /** Skip create when the same type was already written recently (default false). */
  dedupeHours?: number | false;
  /** Narrows the dedupe to notifications that start with this text, e.g. one channel. */
  dedupePrefix?: string;
};

export type NotificationDto = {
  id: string;
  type: SocialNotificationType | string;
  content: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
};

function absoluteLink(link: string | null | undefined): string | null {
  if (!link) return null;
  if (link.startsWith('http://') || link.startsWith('https://')) return link;
  const base = getServerEnv().APP_URL.replace(/\/$/, '');
  return `${base}${link.startsWith('/') ? link : `/${link}`}`;
}

async function orgAdminEmails(organizationId: string): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: {
      organizationId,
      deletedAt: null,
      role: { in: ['OWNER', 'ADMIN'] },
    },
    select: { email: true },
  });
  return users.map((u) => u.email).filter(Boolean);
}

async function recentlyNotified(
  organizationId: string,
  type: SocialNotificationType,
  hours: number,
  contentPrefix?: string
): Promise<boolean> {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000);
  const existing = await prisma.socialNotification.findFirst({
    where: {
      organizationId,
      type,
      deletedAt: null,
      createdAt: { gte: since },
      ...(contentPrefix ? { content: { startsWith: contentPrefix } } : {}),
    },
    select: { id: true },
  });
  return Boolean(existing);
}

function toDto(row: {
  id: string;
  type: string;
  content: string;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    content: row.content,
    link: row.link,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Notifications belong to the whole organization, except client requests and chat messages:
 * those are only for staff who may open that client's requests or chat. Campaign budget alerts
 * are for owners and admins, like the Ads page.
 */
function visibleWhere({
  requests,
  chats,
  clients,
}: BellClients): Prisma.SocialNotificationWhereInput {
  if (requests === 'all' && chats === 'all') return {};
  const linkOf = (clientIds: 'all' | string[], link: (customerId: string) => string) =>
    clientIds === 'all' ? {} : { link: { in: clientIds.map(link) } };
  return {
    OR: [
      {
        type: { notIn: ['client_request', 'client_message'] },
        NOT: { type: 'budget_80', link: ADS_LINK },
      },
      { type: 'client_request', ...linkOf(requests, clientRequestsLink) },
      { type: 'client_message', ...linkOf(chats, clientChatLink) },
    ],
    // Every other alert: only when it names one of this member's clients.
    ...(clients === 'all'
      ? {}
      : {
          AND: [
            {
              OR: [
                { type: { in: ['client_request', 'client_message'] } },
                ...clients.map((id) => ({ link: { contains: clientLink('', id).slice(1) } })),
              ],
            },
          ],
        }),
  };
}

/** The unchanging start of a budget alert (`Campaign "X"`, `AI spend`): the amounts after it move. */
export function budgetSubject(content: string): string {
  return content.split(/ (?:has spent|is at) /)[0];
}

/** What went wrong, without calling a post unpublished that is live or may be. */
function failureText(
  post: string,
  failed: { platform: string; message: string; underLivePost: boolean }
): string {
  const where = providerLabel(failed.platform);
  const reason = failed.message.slice(0, 280);
  if (mayBeLive(failed.message)) {
    return failed.underLivePost
      ? `${post} is live on ${where}. A comment or thread part after it was not confirmed and may be live too, so check ${where} before you post that part again.`
      : `${post} may already be live on ${where}: publishing stopped before it was confirmed. Check ${where} before you post it again.`;
  }
  return failed.underLivePost
    ? `${post} is live on ${where}, but a comment or thread part after it was not published. ${reason}`
    : `${post} was not published on ${where}. ${reason}`;
}

export const notificationService = {
  /**
   * Persist a SocialNotification and optionally email org owners/admins.
   * Email never throws; DB write errors are logged and rethrown by callers that care.
   */
  async create(input: CreateNotificationInput): Promise<NotificationDto | null> {
    const dedupeHours = input.dedupeHours === false ? false : (input.dedupeHours ?? false);
    if (dedupeHours !== false) {
      const exists = await recentlyNotified(
        input.organizationId,
        input.type,
        dedupeHours,
        input.dedupePrefix
      );
      if (exists) return null;
    }

    const link =
      input.link && input.customerId
        ? clientLink(input.link, input.customerId)
        : (input.link ?? null);
    const row = await prisma.socialNotification.create({
      data: {
        organizationId: input.organizationId,
        type: input.type,
        content: input.content,
        link,
      },
    });

    if (input.email !== false) {
      try {
        const to = await orgAdminEmails(input.organizationId);
        if (to.length > 0) {
          const label = NOTIFICATION_TYPE_LABELS[input.type] ?? input.type;
          await sendNotificationEmail({
            to,
            subject: `[Podo Social] ${label}`,
            title: label,
            body: input.content,
            actionUrl: absoluteLink(link),
          });
        }
      } catch (err) {
        console.error('[notifications] email soft-fail', err);
      }
    }

    return toDto(row);
  },

  async list(
    organizationId: string,
    clients: BellClients,
    options?: { unreadOnly?: boolean; limit?: number }
  ): Promise<{ items: NotificationDto[]; unreadCount: number }> {
    const limit = Math.min(options?.limit ?? LIST_LIMIT, 50);
    const where = {
      organizationId,
      deletedAt: null,
      ...visibleWhere(clients),
      ...(options?.unreadOnly ? { readAt: null } : {}),
    };

    const [rows, unreadCount] = await Promise.all([
      prisma.socialNotification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
      prisma.socialNotification.count({
        where: {
          organizationId,
          deletedAt: null,
          readAt: null,
          ...visibleWhere(clients),
        },
      }),
    ]);

    return { items: rows.map(toDto), unreadCount };
  },

  async markRead(
    organizationId: string,
    clients: BellClients,
    id: string
  ): Promise<NotificationDto | null> {
    const existing = await prisma.socialNotification.findFirst({
      where: { id, organizationId, deletedAt: null, ...visibleWhere(clients) },
    });
    if (!existing) return null;
    if (existing.readAt) return toDto(existing);

    const updated = await prisma.socialNotification.update({
      where: { id },
      data: { readAt: new Date() },
    });
    return toDto(updated);
  },

  async markAllRead(organizationId: string, clients: BellClients): Promise<{ updated: number }> {
    const result = await prisma.socialNotification.updateMany({
      where: { organizationId, deletedAt: null, readAt: null, ...visibleWhere(clients) },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  },

  /** Convenience helpers used at hook points. */

  async approvalNeeded(
    organizationId: string,
    customerId: string,
    group: string,
    step: 'INTERNAL' | 'CLIENT'
  ) {
    const who = step === 'INTERNAL' ? 'internal review' : 'the client’s approval';
    const post = await describePost(organizationId, customerId, group);
    return this.create({
      organizationId,
      type: 'approval_needed',
      content: aboutClient(post.client, `${post.label} is waiting for ${who}.`),
      link: post.link,
      customerId,
    });
  },

  async postFailed(
    organizationId: string,
    failed: {
      customerId: string | null;
      group: string;
      platform: string;
      message: string;
      /** A comment or later part of a thread failed: the post itself is live. */
      underLivePost: boolean;
    }
  ) {
    const post = await describePost(organizationId, failed.customerId, failed.group);
    return this.create({
      organizationId,
      type: 'post_failed',
      content: aboutClient(post.client, failureText(post.label, failed)),
      link: post.link,
      customerId: failed.customerId,
    });
  },

  tokenExpired(
    organizationId: string,
    channelName: string,
    link = '/dashboard/social/channels',
    customerId?: string | null
  ) {
    const content = `Reconnect required: "${channelName}" token expired or was revoked.`;
    return this.create({
      organizationId,
      type: 'token_expired',
      content,
      link,
      customerId,
      dedupeHours: DEDUPE_HOURS,
      // Per channel: a second channel that expires the same day needs its own alert.
      dedupePrefix: content,
    });
  },

  slaBreached(organizationId: string, content: string, link: string, customerId: string | null) {
    return this.create({
      organizationId,
      type: 'sla_breached',
      content,
      link,
      customerId,
    });
  },

  budget80(organizationId: string, content: string, link?: string) {
    return this.create({
      organizationId,
      type: 'budget_80',
      content,
      link: link ?? '/dashboard/social/ads',
      dedupeHours: DEDUPE_HOURS,
      dedupePrefix: budgetSubject(content),
    });
  },

  /** Someone sent the public data deletion form with a team member's email. */
  dataDeletionRequested(organizationId: string, email: string) {
    const content = `Data deletion request from ${email}. Nothing is deleted until an owner or admin confirms it in Settings.`;
    return this.create({
      organizationId,
      type: 'alert',
      content,
      link: '/dashboard/social/settings?tab=deletion',
      dedupeHours: DEDUPE_HOURS,
      dedupePrefix: content,
    });
  },

  /**
   * Campaigns of one ad account that reached 80% of their daily budget. In the app only. `subject`
   * starts the text and names the account and its day, so a day gets one bell: a later call for the
   * same day updates the text, also when the bell was already read.
   */
  async campaignBudgets80(
    organizationId: string,
    subject: string,
    content: string
  ): Promise<NotificationDto | null> {
    const today = await prisma.socialNotification.findFirst({
      where: {
        organizationId,
        type: 'budget_80',
        link: ADS_LINK,
        content: { startsWith: subject },
      },
      select: { id: true, content: true },
    });
    if (today) {
      if (today.content !== content) {
        await prisma.socialNotification.update({ where: { id: today.id }, data: { content } });
      }
      return null;
    }
    return this.create({
      organizationId,
      type: 'budget_80',
      content,
      link: ADS_LINK,
      email: false,
    });
  },

  newLead(organizationId: string, customerId: string | null, source: string, leadId?: string) {
    return this.create({
      organizationId,
      type: 'new_lead',
      content: `New lead from ${source}.`,
      link: leadId ? `/dashboard/social/leads?lead=${leadId}` : '/dashboard/social/leads',
      customerId,
    });
  },

  /** The AI weekly plan wrote new posts for a client. */
  async planReady(
    organizationId: string,
    plan: {
      customerId: string;
      customerName: string;
      created: number;
      needMedia: number;
      sentToClient: number;
      /** What the AI went by, e.g. "Learned from: 6 results, 3 edits". */
      learned?: string;
      /** Writing rules the AI suggested this week, waiting on the AI assistant page. */
      newRules?: number;
    }
  ): Promise<NotificationDto | null> {
    if (plan.created === 0) return null;
    const parts = [
      `Weekly plan for ${plan.customerName}: ${plan.created} new post${plan.created === 1 ? '' : 's'}.`,
    ];
    if (plan.sentToClient > 0) parts.push(`${plan.sentToClient} sent to the client for approval.`);
    if (plan.needMedia > 0) {
      parts.push(
        `${plan.needMedia} need${plan.needMedia === 1 ? 's' : ''} an image or video first.`
      );
    }
    if (plan.learned) parts.push(`${plan.learned}.`);
    if (plan.newRules) {
      parts.push(`${plan.newRules} new writing rule${plan.newRules === 1 ? '' : 's'} to check.`);
    }
    return this.create({
      organizationId,
      type: 'plan_ready',
      content: parts.join(' '),
      link: '/dashboard/social/calendar',
      customerId: plan.customerId,
    });
  },

  /** "Draft the month" is done. In the app only, no email. */
  campaignDrafted(organizationId: string, customer: { id: string; name: string }, title: string) {
    return this.create({
      organizationId,
      type: 'plan_ready',
      content: `${customer.name}: the month is drafted on the theme "${title}". The drafts wait in the calendar to be checked.`,
      link: '/dashboard/social/calendar',
      customerId: customer.id,
      email: false,
    });
  },

  /** The daily run made drafts from a client's content sheet. In the app only, no email. */
  sheetDraftsReady(
    organizationId: string,
    customer: { id: string; name: string },
    created: number
  ) {
    return this.create({
      organizationId,
      type: 'sheet_drafts',
      content: `${customer.name}: ${created} new draft${created === 1 ? '' : 's'} from the content sheet to review.`,
      link: '/dashboard/social/calendar',
      customerId: customer.id,
      email: false,
    });
  },

  /** A client approved a post in the portal, or asked for a change. */
  async clientDecided(
    organizationId: string,
    decision: {
      customerId: string;
      customerName: string;
      decision: 'approved' | 'rejected';
      reason?: string | null;
      group: string;
    }
  ) {
    const reason = decision.reason?.trim().slice(0, 280);
    const post = await describePost(organizationId, decision.customerId, decision.group);
    const content =
      decision.decision === 'approved'
        ? `${decision.customerName} approved ${post.label}.${reason ? ` ${reason}` : ''}`
        : `${decision.customerName} asked for a change to ${post.label}${reason ? `: ${reason}` : '.'}`;
    return this.create({
      organizationId,
      type: 'client_decided',
      content,
      link: post.link,
      customerId: decision.customerId,
    });
  },

  /** A client approved several posts at once: one message instead of one per post. */
  clientApprovedMany(
    organizationId: string,
    decision: { customerId: string; customerName: string; approved: number }
  ) {
    const count = `${decision.approved} post${decision.approved === 1 ? '' : 's'}`;
    return this.create({
      organizationId,
      type: 'client_decided',
      content: `${decision.customerName} approved ${count}. The calendar shows when each one goes out.`,
      link: '/dashboard/social/calendar',
      customerId: decision.customerId,
    });
  },

  /** A scheduled post was held back: not approved by the client, or not finished. */
  async publishHeld(
    organizationId: string,
    post: {
      customerId: string | null;
      customerName: string | null;
      group: string;
      reason: 'not_approved' | 'open_hold';
    }
  ) {
    const why =
      post.reason === 'open_hold'
        ? 'because its text still starts with [HOLD]. Finish that part first'
        : 'because the client has not approved it';
    const { label, link } = await describePost(organizationId, post.customerId, post.group);
    return this.create({
      organizationId,
      type: 'approval_needed',
      content: aboutClient(
        post.customerName,
        `${label} was not published, ${why}. It is back in internal review.`
      ),
      link,
      customerId: post.customerId,
    });
  },

  /**
   * A client wrote in the chat. One bell and one email per client in 15 minutes: a new bell in
   * that time only when the last one was already read, and then without an email.
   */
  async clientMessage(
    organizationId: string,
    client: { customerId: string; customerName: string }
  ): Promise<NotificationDto | null> {
    const link = clientChatLink(client.customerId);
    const last = await prisma.socialNotification.findFirst({
      where: {
        organizationId,
        type: 'client_message',
        link,
        deletedAt: null,
        createdAt: { gte: new Date(Date.now() - CHAT_ALERT_MINUTES * 60_000) },
      },
      orderBy: { createdAt: 'desc' },
      select: { readAt: true },
    });
    if (last && !last.readAt) return null;
    return this.create({
      organizationId,
      type: 'client_message',
      content: `${client.customerName} wrote in Chat.`,
      link,
      email: !last,
    });
  },

  /**
   * A client left a note on a post that waits for their approval. In the app only, and one unread
   * bell per post: a client may leave many notes in a row.
   */
  async clientNote(
    organizationId: string,
    note: { customerId: string; customerName: string; group: string }
  ): Promise<NotificationDto | null> {
    const type = 'client_note';
    const post = await describePost(organizationId, note.customerId, note.group);
    const content = `${note.customerName} left a note on ${post.label}.`;
    const unread = await prisma.socialNotification.findFirst({
      where: { organizationId, type, content, readAt: null, deletedAt: null },
      select: { id: true },
    });
    if (unread) return null;
    return this.create({
      organizationId,
      type,
      content,
      link: post.link,
      customerId: note.customerId,
      email: false,
    });
  },

  /** A client sent a request in the client portal. In-app only: nobody chose to get these by email. */
  clientRequested(
    organizationId: string,
    request: { customerId: string; customerName: string; title: string }
  ) {
    return this.create({
      organizationId,
      type: 'client_request',
      content: `${request.customerName} sent a request: ${request.title}`,
      link: clientRequestsLink(request.customerId),
      email: false,
    });
  },
};
