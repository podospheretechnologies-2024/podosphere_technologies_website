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

/** The person's chat on this number, or the older one of the same client, which then becomes it. */
async function findCrmChat(input: UpsertConversationInput, crmNumberId: string) {
  const { organizationId, waId, customerId } = input;
  const own = await prisma.whatsAppConversation.findUnique({
    where: { organizationId_waId_crmNumberId: { organizationId, waId, crmNumberId } },
  });
  if (own) return own;
  const older = await prisma.whatsAppConversation.findUnique({
    where: { organizationId_waId_crmNumberId: { organizationId, waId, crmNumberId: '' } },
  });
  if (!older || (older.customerId && older.customerId !== customerId)) return null;
  // Only a chat of this very number: one that also used the agency's stays where it is.
  const numbers = await prisma.whatsAppMessage.findMany({
    where: { conversationId: older.id, phoneNumberId: { not: null } },
    distinct: ['phoneNumberId'],
    select: { phoneNumberId: true },
  });
  if (numbers.length !== 1 || numbers[0].phoneNumberId !== crmNumberId) return null;
  return prisma.whatsAppConversation.update({
    where: { id: older.id },
    data: { crmNumberId, customerId: customerId ?? older.customerId },
  });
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

  /** The chat of a client with this person, also when PodoCRM brings it. */
  async findClientChat(organizationId: string, waId: string, customerId: string | null) {
    const own = await this.findConversation(organizationId, waId);
    if (own || !customerId) return own;
    return prisma.whatsAppConversation.findFirst({
      where: { organizationId, waId, customerId },
      orderBy: { lastMessageAt: 'desc' },
    });
  },

  /** The chats of a PodoCRM number follow the client that its inbox was given to. */
  async moveCrmChats(organizationId: string, crmNumberId: string, customerId: string) {
    await prisma.whatsAppConversation.updateMany({
      where: { organizationId, crmNumberId },
      data: { customerId },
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

  listMessages(organizationId: string, conversationId: string) {
    return prisma.whatsAppMessage.findMany({
      where: { organizationId, conversationId },
      orderBy: { timestamp: 'asc' },
      take: 500,
    });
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
    const existing = crmNumberId
      ? await findCrmChat(input, crmNumberId)
      : await this.findConversation(input.organizationId, input.waId);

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
          unreadCount: input.inbound ? existing.unreadCount + 1 : existing.unreadCount,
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
        unreadCount: input.inbound ? 1 : 0,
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
