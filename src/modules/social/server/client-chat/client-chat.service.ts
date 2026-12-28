import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { socialCustomerIdWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { CHAT_PAGE_SIZE } from '../../config/client-chat';
import {
  parsePortalTabsConfig,
  portalTabLevel,
  type PortalAccessLevel,
} from '../../config/portal-tabs';
import type {
  AgencyChatListItem,
  AgencyChatPage,
  ChatMessage,
  ChatPage,
  ChatSide,
} from '../../types/client-chat';
import type { PortalSession } from '../approvals/approval.service';
import { clientView } from '../portal/portal-post-visibility';
import { clientChatAlertService } from './client-chat-alert.service';
import {
  chatFileResponse,
  chatFileService,
  hasFiles,
  messageFiles,
  type ChatUpload,
} from './chat-file.service';
import type { SendChatBody } from './client-chat.schema';

/** One client of one organization. Every query below filters on both. */
export type ChatTenant = { organizationId: string; customerId: string };
type ChatReader = ChatTenant & { side: ChatSide; readerId: string };
type ChatSender = ChatTenant & { side: ChatSide; senderId: string; senderName: string };

const ABOUT_LABEL_LENGTH = 80;
const PREVIEW_LENGTH = 140;

const messageSelect = {
  id: true,
  senderType: true,
  senderName: true,
  body: true,
  media: true,
  postGroup: true,
  requestId: true,
  createdAt: true,
} satisfies Prisma.SocialClientMessageSelect;

type MessageRow = Prisma.SocialClientMessageGetPayload<{ select: typeof messageSelect }>;

function tenantOf({ organizationId, customerId }: ChatTenant): ChatTenant {
  return { organizationId, customerId };
}

/** Each side opens files through its own routes, so its own rights are checked. */
const chatRoute = (tenant: ChatTenant, viewer: ChatSide) =>
  viewer === 'CLIENT' ? '/api/portal/chat' : `/api/social/client-chat/${tenant.customerId}`;

/** Level of a tab whose default does not depend on what the client has connected. */
export function fixedTabLevel(tab: 'chat' | 'content', portalTabs: unknown): PortalAccessLevel {
  return portalTabLevel(tab, {
    hasChannels: false,
    hasAds: false,
    hasShopify: false,
    hasLeadSources: false,
    hasWhatsApp: false,
    portalTabs: parsePortalTabsConfig(portalTabs),
  });
}

export function chatTabLevel(portalTabs: unknown): PortalAccessLevel {
  return fixedTabLevel('chat', portalTabs);
}

/**
 * Short names of the posts and requests these messages are about, from this client only. A client
 * does not read the text of a post that was not sent to them yet.
 */
async function aboutLabels(tenant: ChatTenant, viewer: ChatSide, rows: MessageRow[]) {
  const groups = [...new Set(rows.flatMap((row) => row.postGroup ?? []))];
  const requestIds = [...new Set(rows.flatMap((row) => row.requestId ?? []))];
  const [posts, requests] = await Promise.all([
    groups.length
      ? prisma.socialPost.findMany({
          where: {
            ...tenantOf(tenant),
            group: { in: groups },
            parentPostId: null,
            deletedAt: null,
          },
          select: {
            group: true,
            content: true,
            state: true,
            approvalStep: true,
            error: true,
            settings: true,
          },
        })
      : [],
    requestIds.length
      ? prisma.socialPortalRequest.findMany({
          where: { ...tenantOf(tenant), id: { in: requestIds } },
          select: { id: true, title: true },
        })
      : [],
  ]);
  const visible = new Set(
    clientView(posts).flatMap(({ post, working }) => (working ? [] : [post.group]))
  );
  const postLabel = (post: (typeof posts)[number]) =>
    viewer === 'AGENCY' || visible.has(post.group)
      ? post.content.trim() || 'Post without text'
      : 'A post we are still working on';
  return {
    post: new Map(posts.map((post) => [post.group, postLabel(post)])),
    request: new Map(requests.map((request) => [request.id, request.title])),
  };
}

async function toMessages(
  tenant: ChatTenant,
  viewer: ChatSide,
  rows: MessageRow[]
): Promise<ChatMessage[]> {
  const labels = await aboutLabels(tenant, viewer, rows);
  const short = (label: string) => label.slice(0, ABOUT_LABEL_LENGTH);
  return rows.map((row) => ({
    id: row.id,
    from: row.senderType,
    senderName: row.senderName,
    text: row.body,
    files: messageFiles(row, chatRoute(tenant, viewer)),
    about: row.postGroup
      ? { kind: 'post', label: short(labels.post.get(row.postGroup) ?? 'Deleted post') }
      : row.requestId
        ? { kind: 'request', label: short(labels.request.get(row.requestId) ?? 'Request') }
        : null,
    createdAt: row.createdAt.toISOString(),
  }));
}

async function findMessage(tenant: ChatTenant, id: string) {
  const row = await prisma.socialClientMessage.findFirst({
    where: { ...tenantOf(tenant), id },
    select: { id: true, createdAt: true },
  });
  if (!row) throw new HttpError(404, 'Message not found');
  return row;
}

/** A file somebody sent in this chat. The message must be of this client. */
async function openFile(tenant: ChatTenant, messageId: string, index: string): Promise<Response> {
  const message = await prisma.socialClientMessage.findFirst({
    where: { ...tenantOf(tenant), id: messageId },
    select: { media: true },
  });
  return chatFileResponse(message, index);
}

/** The newest page, or the page before the message `before`. */
async function listMessages(
  tenant: ChatTenant,
  viewer: ChatSide,
  before?: string | null
): Promise<ChatPage> {
  const edge = before ? await findMessage(tenant, before) : null;
  const rows = await prisma.socialClientMessage.findMany({
    where: {
      ...tenantOf(tenant),
      ...(edge
        ? {
            OR: [
              { createdAt: { lt: edge.createdAt } },
              { createdAt: edge.createdAt, id: { lt: edge.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: CHAT_PAGE_SIZE + 1,
    select: messageSelect,
  });
  const page = rows.slice(0, CHAT_PAGE_SIZE).reverse();
  return {
    chatId: tenant.customerId,
    messages: await toMessages(tenant, viewer, page),
    hasMore: rows.length > CHAT_PAGE_SIZE,
  };
}

/** A post or request can only be mentioned in the chat of the client it belongs to. */
async function assertAbout(sender: ChatSender, body: SendChatBody): Promise<void> {
  if (body.postGroup) {
    const posts = await prisma.socialPost.findMany({
      where: { ...tenantOf(sender), group: body.postGroup, deletedAt: null },
      select: { group: true, state: true, approvalStep: true, error: true, settings: true },
    });
    const found = sender.side === 'CLIENT' ? clientView(posts) : posts;
    if (found.length === 0) throw new HttpError(404, 'Post not found');
  }
  if (body.requestId) {
    const request = await prisma.socialPortalRequest.findFirst({
      where: { ...tenantOf(sender), id: body.requestId },
      select: { id: true },
    });
    if (!request) throw new HttpError(404, 'Request not found');
  }
}

async function createMessage(sender: ChatSender, body: SendChatBody): Promise<ChatMessage> {
  const [files] = await Promise.all([
    chatFileService.resolve(tenantOf(sender), body.files),
    assertAbout(sender, body),
  ]);
  const row = await prisma.socialClientMessage.create({
    data: {
      ...tenantOf(sender),
      senderType: sender.side,
      ...(sender.side === 'AGENCY'
        ? { senderUserId: sender.senderId }
        : { approverId: sender.senderId }),
      senderName: sender.senderName.slice(0, 191),
      body: body.text,
      media: files,
      postGroup: body.postGroup ?? null,
      requestId: body.requestId ?? null,
    },
    select: messageSelect,
  });
  const [message] = await toMessages(sender, sender.side, [row]);
  return message!;
}

/** Moves the reader's marker forward to this message. It never moves back. */
async function markRead(reader: ChatReader, messageId: string): Promise<void> {
  const { createdAt } = await findMessage(reader, messageId);
  const key = {
    customerId: reader.customerId,
    readerType: reader.side,
    readerId: reader.readerId,
  };
  const forward = () =>
    prisma.socialClientMessageRead.updateMany({
      where: { ...key, organizationId: reader.organizationId, lastReadAt: { lt: createdAt } },
      data: { lastReadAt: createdAt },
    });
  if ((await forward()).count > 0) return;
  try {
    await prisma.socialClientMessageRead.create({
      data: { ...key, organizationId: reader.organizationId, lastReadAt: createdAt },
    });
  } catch (error) {
    // The marker exists: it is already further, or another tab made it just now.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
      throw error;
    }
    await forward();
  }
}

async function requireChatClient(tenant: ChatTenant) {
  const client = await prisma.socialCustomer.findFirst({
    where: { id: tenant.customerId, organizationId: tenant.organizationId, deletedAt: null },
    select: { id: true, name: true, portalTabs: true },
  });
  if (!client) throw new HttpError(404, 'Client not found');
  return { id: client.id, name: client.name, tab: chatTabLevel(client.portalTabs) };
}

/** Client messages this agency user has not read yet, per client. */
async function agencyUnread(
  organizationId: string,
  userId: string,
  clientIds: string[]
): Promise<Map<string, number>> {
  const reads = await prisma.socialClientMessageRead.findMany({
    where: {
      organizationId,
      readerType: 'AGENCY',
      readerId: userId,
      customerId: { in: clientIds },
    },
    select: { customerId: true, lastReadAt: true },
  });
  const seen = new Set(reads.map((read) => read.customerId));
  const counts = await prisma.socialClientMessage.groupBy({
    by: ['customerId'],
    where: {
      organizationId,
      senderType: 'CLIENT',
      OR: [
        { customerId: { in: clientIds.filter((id) => !seen.has(id)) } },
        ...reads.map((read) => ({
          customerId: read.customerId,
          createdAt: { gt: read.lastReadAt },
        })),
      ],
    },
    _count: { _all: true },
  });
  return new Map(counts.map((row) => [row.customerId, row._count._all]));
}

async function lastMessages(organizationId: string, clientIds: string[]) {
  const newest = await prisma.socialClientMessage.groupBy({
    by: ['customerId'],
    where: { organizationId, customerId: { in: clientIds } },
    _max: { createdAt: true },
  });
  const edges = newest.flatMap(({ customerId, _max }) =>
    _max.createdAt ? [{ customerId, createdAt: _max.createdAt }] : []
  );
  if (edges.length === 0) return new Map<string, AgencyChatListItem['last']>();
  const rows = await prisma.socialClientMessage.findMany({
    where: { organizationId, OR: edges },
    orderBy: { id: 'asc' },
    select: {
      customerId: true,
      senderType: true,
      senderName: true,
      body: true,
      media: true,
      createdAt: true,
    },
  });
  return new Map<string, AgencyChatListItem['last']>(
    rows.map((row) => [
      row.customerId,
      {
        from: row.senderType,
        senderName: row.senderName,
        text: row.body.slice(0, PREVIEW_LENGTH) || (hasFiles(row.media) ? 'Sent a file' : ''),
        createdAt: row.createdAt.toISOString(),
      },
    ])
  );
}

const portalTenant = (session: PortalSession): ChatTenant => ({
  organizationId: session.organizationId,
  customerId: session.customerId,
});

/** "Login as client" is for looking. Writing there would put words in the client's mouth. */
function assertRealClient(session: PortalSession): void {
  if (session.agencyPreview) {
    throw new HttpError(403, 'You are viewing the portal as the client. Write from Chat.');
  }
}

export const clientChatService = {
  /* Portal: organization and client only ever come from the session. */

  listForPortal(session: PortalSession, before?: string | null): Promise<ChatPage> {
    return listMessages(portalTenant(session), 'CLIENT', before);
  },

  async sendFromPortal(session: PortalSession, body: SendChatBody): Promise<ChatMessage> {
    assertRealClient(session);
    const tenant = portalTenant(session);
    const [client, approver] = await Promise.all([
      requireChatClient(tenant),
      prisma.clientApprover.findFirst({
        where: { ...tenant, id: session.approverId },
        select: { name: true, email: true },
      }),
    ]);
    if (!approver) throw new HttpError(404, 'Login not found');
    const message = await createMessage(
      {
        ...tenant,
        side: 'CLIENT',
        senderId: session.approverId,
        senderName: approver.name?.trim() || approver.email,
      },
      body
    );
    void clientChatAlertService
      .alertAgency(tenant, client.name)
      .catch((error) => console.error('[client-chat] agency alert failed', error));
    return message;
  },

  fileForPortal(session: PortalSession, messageId: string, index: string): Promise<Response> {
    return openFile(portalTenant(session), messageId, index);
  },

  async markReadForPortal(session: PortalSession, messageId: string): Promise<void> {
    if (session.agencyPreview) return;
    await markRead(
      { ...portalTenant(session), side: 'CLIENT', readerId: session.approverId },
      messageId
    );
  },

  async unreadForPortal(session: PortalSession): Promise<number> {
    const tenant = portalTenant(session);
    const read = await prisma.socialClientMessageRead.findFirst({
      where: { ...tenant, readerType: 'CLIENT', readerId: session.approverId },
      select: { lastReadAt: true },
    });
    return prisma.socialClientMessage.count({
      where: {
        ...tenant,
        senderType: 'AGENCY',
        ...(read ? { createdAt: { gt: read.lastReadAt } } : {}),
      },
    });
  },

  /* Agency: callers pass a scope or a client they already checked with `requireClient`. */

  /** Every client in scope, the latest chat first, then clients without messages by name. */
  async listForAgency(scope: ClientScope, userId: string): Promise<AgencyChatListItem[]> {
    const clients = await prisma.socialCustomer.findMany({
      where: {
        organizationId: scope.organizationId,
        deletedAt: null,
        ...socialCustomerIdWhere(scope),
      },
      select: { id: true, name: true, portalTabs: true },
      orderBy: { name: 'asc' },
    });
    if (clients.length === 0) return [];
    const ids = clients.map((client) => client.id);
    const [last, unread] = await Promise.all([
      lastMessages(scope.organizationId, ids),
      agencyUnread(scope.organizationId, userId, ids),
    ]);
    return clients
      .map((client) => ({
        clientId: client.id,
        clientName: client.name,
        tab: chatTabLevel(client.portalTabs),
        unread: unread.get(client.id) ?? 0,
        last: last.get(client.id) ?? null,
      }))
      .sort((a, b) => (b.last?.createdAt ?? '').localeCompare(a.last?.createdAt ?? ''));
  },

  /** Unread client messages of all clients in scope, for the menu. */
  async unreadForAgency(scope: ClientScope, userId: string): Promise<number> {
    const clients = await prisma.socialCustomer.findMany({
      where: {
        organizationId: scope.organizationId,
        deletedAt: null,
        ...socialCustomerIdWhere(scope),
      },
      select: { id: true },
    });
    if (clients.length === 0) return 0;
    const ids = clients.map((client) => client.id);
    const unread = await agencyUnread(scope.organizationId, userId, ids);
    return [...unread.values()].reduce((sum, count) => sum + count, 0);
  },

  async getForAgency(
    tenant: ChatTenant,
    before?: string | null
  ): Promise<Omit<AgencyChatPage, 'canManagePortal'>> {
    const client = await requireChatClient(tenant);
    const [page, logins] = await Promise.all([
      listMessages(tenant, 'AGENCY', before),
      prisma.clientApprover.count({ where: { ...tenantOf(tenant), disabledAt: null } }),
    ]);
    return { ...page, client: { ...client, logins } };
  },

  async sendFromAgency(
    tenant: ChatTenant,
    user: { id: string; name: string },
    body: SendChatBody
  ): Promise<ChatMessage> {
    const client = await requireChatClient(tenant);
    if (client.tab === 'off') {
      throw new HttpError(409, "Turn on the Chat tab in this client's portal first.");
    }
    const message = await createMessage(
      { ...tenantOf(tenant), side: 'AGENCY', senderId: user.id, senderName: user.name },
      body
    );
    void clientChatAlertService
      .emailClient(tenantOf(tenant), client.name)
      .catch((error) => console.error('[client-chat] client email failed', error));
    return message;
  },

  /**
   * A line the app writes by itself, shown on the agency's side under its own sender name. It is
   * not a new message from a person, so nobody is emailed about it.
   */
  async postAutomatic(tenant: ChatTenant, senderName: string, text: string): Promise<void> {
    await prisma.socialClientMessage.create({
      data: { ...tenantOf(tenant), senderType: 'AGENCY', senderName, body: text, media: [] },
    });
  },

  async uploadForAgency(tenant: ChatTenant, input: ChatUpload) {
    await requireChatClient(tenant);
    return chatFileService.upload(tenant, input);
  },

  async fileForAgency(tenant: ChatTenant, messageId: string, index: string): Promise<Response> {
    await requireChatClient(tenant);
    return openFile(tenant, messageId, index);
  },

  uploadForPortal(session: PortalSession, input: ChatUpload) {
    assertRealClient(session);
    return chatFileService.upload(portalTenant(session), input);
  },

  markReadForAgency(tenant: ChatTenant, userId: string, messageId: string): Promise<void> {
    return markRead({ ...tenantOf(tenant), side: 'AGENCY', readerId: userId }, messageId);
  },
};
