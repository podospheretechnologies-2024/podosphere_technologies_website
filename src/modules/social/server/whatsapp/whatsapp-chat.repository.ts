import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';

export type WhatsAppMessageSource = 'customer' | 'podosocial' | 'podocrm' | 'unknown';

export interface UpsertConversationInput {
  organizationId: string;
  /** Set when the connection/client is known (webhook / scoped send). */
  customerId?: string | null;
  waId: string;
  contactName?: string | null;
  preview: string;
  timestamp: Date;
  inbound: boolean;
  /** Set for a chat that PodoCRM brings (see crm-chat-link.ts): its business number. */
  crmNumberId?: string;
}

export interface CreateMessageInput {
  organizationId: string;
  conversationId: string;
  wamid?: string | null;
  direction: 'inbound' | 'outbound';
  type?: string;
  body: string;
  status?: string | null;
  source?: WhatsAppMessageSource | null;
  senderLabel?: string | null;
  /** Business number the message went through. Required so no write path can forget it. */
  phoneNumberId: string | null;
  timestamp: Date;
}

/** The stored message with this wamid, with missing source/sender/number filled in. */
async function fillKnownMessage(input: CreateMessageInput) {
  if (input.wamid) {
    const existing = await prisma.whatsAppMessage.findUnique({ where: { wamid: input.wamid } });
    if (existing) {
      const needsSource = !existing.source && input.source;
      const needsSender = !existing.senderLabel && input.senderLabel;
      const needsNumber = !existing.phoneNumberId && input.phoneNumberId;
      if (needsSource || needsSender || needsNumber) {
        return prisma.whatsAppMessage.update({
          where: { id: existing.id },
          data: {
            source: needsSource ? input.source : existing.source,
            senderLabel: needsSender ? input.senderLabel : existing.senderLabel,
            ...(needsNumber ? { phoneNumberId: input.phoneNumberId } : {}),
          },
        });
      }
      return existing;
    }
  }
  return null;
}

function insertMessage(input: CreateMessageInput) {
  return prisma.whatsAppMessage.create({
    data: {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      wamid: input.wamid ?? null,
      direction: input.direction,
      type: input.type ?? 'text',
      body: input.body,
      status: input.status ?? null,
      source: input.source ?? null,
      senderLabel: input.senderLabel?.slice(0, 191) ?? null,
      phoneNumberId: input.phoneNumberId,
      timestamp: input.timestamp,
    },
  });
}

async function storeMessage(input: CreateMessageInput) {
  const known = await fillKnownMessage(input);
  if (known) return { message: known, isNew: false };
  try {
    return { message: await insertMessage(input), isNew: true };
  } catch (error) {
    // Lost the race on the unique wamid: another delivery stored it in between.
    if ((error as { code?: string } | null)?.code !== 'P2002') throw error;
    const stored = await fillKnownMessage(input);
    if (!stored) throw error;
    return { message: stored, isNew: false };
  }
}

/**
 * True when every message of the chat went through this number. One that also used another number,
 * or has old messages that never recorded theirs, stays where it is.
 */
async function isOnlyOnNumber(conversationId: string, phoneNumberId: string): Promise<boolean> {
  const numbers = await prisma.whatsAppMessage.findMany({
    where: { conversationId },
    distinct: ['phoneNumberId'],
    select: { phoneNumberId: true },
  });
  return numbers.length === 1 && numbers[0].phoneNumberId === phoneNumberId;
}

export const whatsappChatRepository = {
  /** `ownOnly`: without the chats that PodoCRM brings. */
  listConversations(scope: ClientScope, { ownOnly }: { ownOnly?: boolean } = {}) {
    return prisma.whatsAppConversation.findMany({
      where: { ...scopeWhere(scope), ...(ownOnly ? { crmNumberId: '' } : {}) },
      orderBy: { lastMessageAt: 'desc' },
      take: 200,
    });
  },

  /** The chat with this person; of the ones on a PodoCRM number only when `crmNumberId` names it. */
  findConversation(organizationId: string, waId: string, crmNumberId = '') {
    return prisma.whatsAppConversation.findUnique({
      where: { organizationId_waId_crmNumberId: { organizationId, waId, crmNumberId } },
    });
  },

  /** The chat on a PodoCRM number, or the older one from before its chats came from there. */
  async findNumberChat(organizationId: string, waId: string, crmNumberId = '') {
    return (
      (crmNumberId ? await this.findConversation(organizationId, waId, crmNumberId) : null) ??
      (await this.findConversation(organizationId, waId))
    );
  },

  /** The chat of a client with this person, also when PodoCRM brings it. Never another client's. */
  async findClientChat(organizationId: string, waId: string, customerId: string | null) {
    const own = await this.findConversation(organizationId, waId);
    if (!customerId) return own;
    if (own && (!own.customerId || own.customerId === customerId)) return own;
    return prisma.whatsAppConversation.findFirst({
      where: { organizationId, waId, customerId },
      orderBy: { lastMessageAt: 'desc' },
    });
  },

  /** The chats that this number already has here, for the client that its inbox was given to. */
  async adoptCrmChats(organizationId: string, crmNumberId: string, customerId: string) {
    const older = await prisma.whatsAppConversation.findMany({
      where: {
        organizationId,
        crmNumberId: '',
        OR: [{ customerId: null }, { customerId }],
        messages: { some: { phoneNumberId: crmNumberId } },
      },
      select: { id: true, waId: true },
    });
    for (const { id, waId } of older) {
      if (!(await isOnlyOnNumber(id, crmNumberId))) continue;
      if (await this.findConversation(organizationId, waId, crmNumberId)) continue;
      await prisma.whatsAppConversation.update({ where: { id }, data: { crmNumberId, customerId } });
    }
  },

  /** The chats of a PodoCRM number follow the client that its inbox was given to. */
  async moveCrmChats(organizationId: string, crmNumberId: string, customerId: string) {
    await prisma.whatsAppConversation.updateMany({
      where: { organizationId, crmNumberId },
      data: { customerId },
    });
  },

  async addUnread(conversationId: string) {
    await prisma.whatsAppConversation.update({
      where: { id: conversationId },
      data: { unreadCount: { increment: 1 } },
    });
  },

  async setOptedOut(conversationId: string, at: Date) {
    await prisma.whatsAppConversation.update({
      where: { id: conversationId },
      data: { optedOutAt: at },
    });
  },

  /** STOP counts for the person, whichever of our numbers they wrote it to. */
  async hasOptedOut(organizationId: string, waId: string): Promise<boolean> {
    const chat = await prisma.whatsAppConversation.findFirst({
      where: { organizationId, waId, optedOutAt: { not: null } },
      select: { id: true },
    });
    return Boolean(chat);
  },

  findMessageByWamid(wamid: string) {
    return prisma.whatsAppMessage.findUnique({ where: { wamid } });
  },

  findConversationById(scope: ClientScope, id: string, { ownOnly }: { ownOnly?: boolean } = {}) {
    return prisma.whatsAppConversation.findFirst({
      where: { id, ...scopeWhere(scope), ...(ownOnly ? { crmNumberId: '' } : {}) },
    });
  },

  /** The newest 500, oldest first. */
  async listMessages(organizationId: string, conversationId: string) {
    const newest = await prisma.whatsAppMessage.findMany({
      where: { organizationId, conversationId },
      orderBy: { timestamp: 'desc' },
      take: 500,
    });
    return newest.reverse();
  },

  /** Most recent messages of one business number (for PodoCRM history backfill), oldest→newest. */
  async listRecentWithConversation(organizationId: string, phoneNumberId: string, take = 400) {
    const rows = await prisma.whatsAppMessage.findMany({
      where: { organizationId, phoneNumberId },
      include: {
        conversation: { select: { waId: true, contactName: true } },
      },
      orderBy: { timestamp: 'desc' },
      take,
    });
    return rows.reverse();
  },

  async upsertConversation(input: UpsertConversationInput) {
    const { crmNumberId = '' } = input;
    // Such a message can come from PodoCRM and from Meta at once: addUnread counts it once stored.
    const counts = input.inbound && !crmNumberId;
    const existing = await this.findConversation(input.organizationId, input.waId, crmNumberId);

    if (existing) {
      // PodoCRM can bring a message late: it must not look like the newest one.
      const late = Boolean(crmNumberId) && input.timestamp < existing.lastMessageAt;
      const lateInbound =
        Boolean(crmNumberId) && existing.lastInboundAt && input.timestamp < existing.lastInboundAt;
      return prisma.whatsAppConversation.update({
        where: { id: existing.id },
        data: {
          contactName: input.contactName ?? existing.contactName,
          customerId: existing.customerId ?? input.customerId ?? null,
          lastMessageAt: late ? existing.lastMessageAt : input.timestamp,
          lastInboundAt: input.inbound && !lateInbound ? input.timestamp : existing.lastInboundAt,
          lastPreview: late ? existing.lastPreview : input.preview.slice(0, 500),
          unreadCount: existing.unreadCount + (counts ? 1 : 0),
        },
      });
    }

    return prisma.whatsAppConversation.create({
      data: {
        organizationId: input.organizationId,
        customerId: input.customerId ?? null,
        waId: input.waId,
        crmNumberId,
        contactName: input.contactName ?? null,
        lastMessageAt: input.timestamp,
        lastInboundAt: input.inbound ? input.timestamp : null,
        lastPreview: input.preview.slice(0, 500),
        unreadCount: counts ? 1 : 0,
      },
    });
  },

  /** Automatic replies sent in one chat since a moment (loop protection). */
  listSentBy(
    organizationId: string,
    conversationId: string,
    senderLabel: string,
    since: Date
  ): Promise<{ body: string; timestamp: Date }[]> {
    return prisma.whatsAppMessage.findMany({
      where: {
        organizationId,
        conversationId,
        direction: 'outbound',
        senderLabel,
        timestamp: { gte: since },
      },
      select: { body: true, timestamp: true },
      orderBy: { timestamp: 'desc' },
      take: 20,
    });
  },

  /**
   * Stores a message once per wamid. `isNew` is true for exactly one caller, also when Meta
   * delivers the same webhook twice at the same time.
   */
  claimMessage(input: CreateMessageInput) {
    return storeMessage(input);
  },

  async createMessage(input: CreateMessageInput) {
    return (await storeMessage(input)).message;
  },

  markRead(scope: ClientScope, conversationId: string) {
    return prisma.whatsAppConversation.updateMany({
      where: { id: conversationId, ...scopeWhere(scope) },
      data: { unreadCount: 0 },
    });
  },

  /** Never backwards: a late "delivered" does not replace "read". False when nothing changed. */
  async raiseMessageStatus(organizationId: string, wamid: string, status: string) {
    const order = ['sent', 'delivered', 'read'];
    const lower = status === 'failed' ? ['sent'] : order.slice(0, order.indexOf(status));
    const { count } = await prisma.whatsAppMessage.updateMany({
      where: {
        organizationId,
        wamid,
        direction: 'outbound',
        OR: [{ status: null }, { status: { in: lower } }],
      },
      data: { status },
    });
    return count > 0;
  },

  updateMessageStatus(wamid: string, status: string) {
    return prisma.whatsAppMessage.updateMany({
      where: { wamid },
      data: { status },
    });
  },
};
