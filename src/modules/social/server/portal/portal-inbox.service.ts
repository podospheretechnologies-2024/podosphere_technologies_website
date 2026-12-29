import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { readInboxMessage } from '../../lib/inbox-media';
import type { InboxMediaItem } from '../../types/inbox';
import type { PortalSession } from '../approvals/approval.service';
import { inboxService } from '../inbox/inbox.service';

export type PortalInboxThreadRow = {
  id: string;
  platform: string;
  kind: 'comment' | 'dm' | null;
  contactName: string | null;
  preview: string | null;
  unreadCount: number;
  lastMessageAt: string;
  awaitingReply: boolean;
  /** Settled by the team, or the comment was deleted. A closed chat waits for nobody. */
  closed: boolean;
};

export const PORTAL_INBOX_VIEWS = ['all', 'waiting', 'closed'] as const;
export type PortalInboxView = (typeof PORTAL_INBOX_VIEWS)[number];

/** The same "waiting" as the tile on the Overview. */
const VIEW_WHERE: Record<PortalInboxView, Prisma.SocialInboxThreadWhereInput> = {
  all: {},
  waiting: { status: 'open', closedAt: null, lastDirection: 'inbound' },
  closed: { NOT: { status: 'open', closedAt: null } },
};

/** The newest ones only; each view brings its own. */
export const PORTAL_INBOX_MAX = 100;

export type PortalInboxMessageRow = {
  id: string;
  direction: string;
  /** The text without the pictures and files, so it can be empty. */
  body: string;
  media: InboxMediaItem[];
  createdAt: string;
};

export type PortalInboxThreadDetail = PortalInboxThreadRow & {
  messages: PortalInboxMessageRow[];
};

export type PortalInboxSummary = {
  threads: PortalInboxThreadRow[];
  counts: Record<PortalInboxView, number>;
  /** The workspace's time zone: every time a client reads is in it. */
  timeZone: string;
};

export type PortalInboxReplyResult = {
  thread: PortalInboxThreadRow;
  message: PortalInboxMessageRow;
};

function portalScope(session: Pick<PortalSession, 'organizationId' | 'customerId'>): ClientScope {
  return { organizationId: session.organizationId, customerIds: [session.customerId] };
}

function mapKind(kind: string | null | undefined): 'comment' | 'dm' | null {
  return kind === 'comment' || kind === 'dm' ? kind : null;
}

/**
 * Inbound messages since the last answer. An automatic greeting or "we are closed" is not one:
 * `lastDirection` stays 'inbound' after it.
 */
function unansweredMessages(
  messages: { direction: string; sentBy: string | null }[],
  lastDirection: string | null
): number {
  let unreadCount = 0;
  for (const { direction, sentBy } of [...messages].reverse()) {
    if (direction === 'inbound') unreadCount += 1;
    else if (sentBy !== 'auto' || lastDirection !== 'inbound') break;
  }
  return unreadCount;
}

/**
 * Threads for this client: direct customerId match, or legacy rows whose channel
 * belongs to an integration linked to this customer.
 */
async function portalThreadWhere(
  session: Pick<PortalSession, 'organizationId' | 'customerId'>
): Promise<{
  organizationId: string;
  hiddenAt: null;
  OR: Array<Record<string, unknown>>;
}> {
  const integrations = await prisma.socialIntegration.findMany({
    where: {
      organizationId: session.organizationId,
      customerId: session.customerId,
      deletedAt: null,
    },
    select: { internalId: true },
  });
  const channelIds = integrations.map((row) => row.internalId).filter(Boolean);

  return {
    organizationId: session.organizationId,
    // A comment the team hid (spam, abuse) is not shown here either.
    hiddenAt: null,
    OR: [
      { customerId: session.customerId },
      ...(channelIds.length > 0
        ? [{ channelInternalId: { in: channelIds }, customerId: null }]
        : []),
    ],
  };
}

function mapPortalThread(row: {
  id: string;
  platform: string;
  kind: string | null;
  contactName: string | null;
  lastPreview: string | null;
  lastMessageAt: Date;
  lastDirection: string | null;
  status: string;
  closedAt: Date | null;
  messages?: { direction: string; sentBy: string | null }[];
}): PortalInboxThreadRow {
  const closed = row.status !== 'open' || row.closedAt !== null;
  const awaitingReply = !closed && row.lastDirection === 'inbound';
  return {
    id: row.id,
    platform: row.platform,
    kind: mapKind(row.kind),
    contactName: row.contactName,
    preview: row.lastPreview,
    unreadCount: awaitingReply ? unansweredMessages(row.messages ?? [], row.lastDirection) : 0,
    lastMessageAt: row.lastMessageAt.toISOString(),
    awaitingReply,
    closed,
  };
}

/**
 * Who the client's answer is from, or null. The answer may show the first word to a stranger on a
 * website: never an email address, and not the client's name when the agency is logged in as them.
 */
async function senderNameOf(session: PortalSession): Promise<string | null> {
  if (session.agencyPreview) return null;
  const { approverId: id, organizationId, customerId } = session;
  const approver = await prisma.clientApprover.findFirst({
    where: { id, organizationId, customerId },
    select: { name: true },
  });
  return approver?.name?.trim() || null;
}

/**
 * Client-portal Inbox: session org + customer only.
 * No assignee, AI drafts, SLA internals, tokens, or other clients.
 */
export const portalInboxService = {
  async listThreads(
    session: Pick<PortalSession, 'organizationId' | 'customerId'>,
    view: PortalInboxView = 'all'
  ): Promise<PortalInboxSummary> {
    const mine = await portalThreadWhere(session);
    const count = (name: PortalInboxView) =>
      prisma.socialInboxThread.count({ where: { ...mine, ...VIEW_WHERE[name] } });
    const threads = prisma.socialInboxThread.findMany({
      where: { ...mine, ...VIEW_WHERE[view] },
      orderBy: { lastMessageAt: 'desc' },
      take: PORTAL_INBOX_MAX,
      select: {
        id: true,
        platform: true,
        kind: true,
        contactName: true,
        lastPreview: true,
        lastMessageAt: true,
        lastDirection: true,
        status: true,
        closedAt: true,
        messages: {
          orderBy: { createdAt: 'asc' },
          select: { direction: true, sentBy: true },
        },
      },
    });
    const [rows, all, waiting, closed, timeZone] = await Promise.all([
      threads,
      count('all'),
      count('waiting'),
      count('closed'),
      orgTimeZone(session.organizationId),
    ]);

    return {
      threads: rows.map(mapPortalThread),
      counts: { all, waiting, closed },
      timeZone,
    };
  },

  async getThread(
    session: Pick<PortalSession, 'organizationId' | 'customerId'>,
    threadId: string
  ): Promise<PortalInboxThreadDetail> {
    const where = await portalThreadWhere(session);
    const thread = await prisma.socialInboxThread.findFirst({
      where: { id: threadId, ...where },
      select: {
        id: true,
        platform: true,
        kind: true,
        contactName: true,
        lastPreview: true,
        lastMessageAt: true,
        lastDirection: true,
        status: true,
        closedAt: true,
        messages: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            direction: true,
            sentBy: true,
            body: true,
            media: true,
            createdAt: true,
          },
        },
      },
    });
    if (!thread) throw new HttpError(404, 'Thread not found');

    return {
      ...mapPortalThread(thread),
      messages: thread.messages.map((message) => ({
        id: message.id,
        direction: message.direction,
        ...readInboxMessage(message.body, message.media),
        createdAt: message.createdAt.toISOString(),
      })),
    };
  },

  /**
   * Reply via admin inboxService with forced client scope — never trusts body clientId.
   * Call only from routes that already passed requirePortalTab('inbox', 'act').
   * Owned by Phase 4; kept here so act API and isolation tests stay wired.
   */
  async reply(
    session: PortalSession,
    threadId: string,
    text: string
  ): Promise<PortalInboxReplyResult> {
    await this.getThread(session, threadId);

    const result = await inboxService.reply(portalScope(session), threadId, text, {
      sentBy: 'client',
      senderName: await senderNameOf(session),
    });

    await logAudit({
      action: 'portal.inbox.reply',
      targetType: 'inbox_thread',
      targetId: threadId,
      metadata: {
        customerId: session.customerId,
        approverId: session.approverId,
        messageId: result.message.id,
      },
    });

    return {
      thread: {
        id: result.id,
        platform: result.platform,
        kind: mapKind(result.kind),
        contactName: result.contactName,
        preview: result.lastPreview,
        unreadCount: 0,
        lastMessageAt: result.lastMessageAt,
        awaitingReply: false,
        closed: result.status === 'closed' || Boolean(result.closedAt),
      },
      message: {
        id: result.message.id,
        direction: result.message.direction,
        body: result.message.body,
        media: result.message.media,
        createdAt: result.message.createdAt,
      },
    };
  },
};
