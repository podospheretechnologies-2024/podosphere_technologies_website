import 'server-only';
import type { WhatsAppConversation } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { ownedWhere } from '@/shared/server/own-scope';
import { CALL_PREVIEW } from '../../config/whatsapp-calls';
import { latest } from './whatsapp-window';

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

/** The key of a chat is never null, so that the database keeps a person's chats apart. */
const clientKeyOf = (customerId: string | null | undefined): string => customerId ?? '';

function isDuplicate(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'P2002';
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
    if (!isDuplicate(error)) throw error;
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

/** Every business number that the messages of a chat recorded. */
async function numbersOf(conversationId: string): Promise<string[]> {
  const rows = await prisma.whatsAppMessage.findMany({
    where: { conversationId, phoneNumberId: { not: null } },
    distinct: ['phoneNumberId'],
    select: { phoneNumberId: true },
  });
  return rows.flatMap(({ phoneNumberId }) => (phoneNumberId ? [phoneNumberId] : []));
}

/**
 * A chat that still has the empty key and is this client's: made before the number had a client. One
 * that also used another number, like the workspace's own, is not.
 */
async function findAdoptable(organizationId: string, waId: string, customerId: string) {
  const chat = await prisma.whatsAppConversation.findFirst({
    where: { organizationId, waId, crmNumberId: '', clientKey: '' },
  });
  if (!chat || chat.customerId === customerId) return chat;
  if (chat.customerId) return null;
  const numbers = await numbersOf(chat.id);
  const own = await prisma.socialWhatsAppConnection.count({
    where: { organizationId, customerId, phoneNumberId: { in: numbers } },
  });
  return own === numbers.length ? chat : null;
}

/** The numbers in a chat that belong to another client now. None when the chat used one number only. */
async function otherClientsNumbers(
  organizationId: string,
  conversationId: string,
  customerId: string
): Promise<string[]> {
  const numbers = await numbersOf(conversationId);
  // The number itself may have moved to another client since; the chat did not.
  if (numbers.length < 2) return [];
  const others = await prisma.socialWhatsAppConnection.findMany({
    where: {
      organizationId,
      phoneNumberId: { in: numbers },
      AND: [{ customerId: { not: null } }, { customerId: { not: customerId } }],
    },
    select: { phoneNumberId: true },
  });
  return others.map(({ phoneNumberId }) => phoneNumberId);
}

/** Puts a message on top of its chat. */
function addToChat(
  existing: WhatsAppConversation,
  input: UpsertConversationInput,
  counts: boolean
) {
  // PodoCRM can bring a message late: it must not look like the newest one.
  const late = Boolean(input.crmNumberId) && input.timestamp < existing.lastMessageAt;
  const lateInbound =
    Boolean(input.crmNumberId) &&
    existing.lastInboundAt &&
    input.timestamp < existing.lastInboundAt;
  return prisma.whatsAppConversation.update({
    where: { id: existing.id },
    data: {
      contactName: input.contactName ?? existing.contactName,
      lastMessageAt: late ? existing.lastMessageAt : input.timestamp,
      lastInboundAt: input.inbound && !lateInbound ? input.timestamp : existing.lastInboundAt,
      lastPreview: late ? existing.lastPreview : input.preview.slice(0, 500),
      unreadCount: existing.unreadCount + (counts ? 1 : 0),
    },
  });
}

/** For the names of who handles a chat, and of its client. */
const withNames = {
  assignee: { select: { name: true } },
  customer: { select: { name: true } },
} as const;

export const whatsappChatRepository = {
  /** `ownOnly`: without the chats that PodoCRM brings. */
  listConversations(scope: ClientScope, { ownOnly }: { ownOnly?: boolean } = {}) {
    return prisma.whatsAppConversation.findMany({
      where: ownedWhere(scope, 'whatsapp', ownOnly ? { crmNumberId: '' } : {}),
      include: withNames,
      orderBy: { lastMessageAt: 'desc' },
      take: 200,
    });
  },

  /** A client's chat with this person; without a client, the workspace's own one. */
  findConversation(
    organizationId: string,
    waId: string,
    customerId: string | null,
    crmNumberId = ''
  ) {
    return prisma.whatsAppConversation.findUnique({
      where: {
        organizationId_waId_crmNumberId_clientKey: {
          organizationId,
          waId,
          crmNumberId,
          clientKey: clientKeyOf(customerId),
        },
      },
    });
  },

  /**
   * The chat that a message from one of a client's numbers belongs to: the one on that PodoCRM
   * number (`crmNumberId`), or else the client's own. Not one that the person has with another number.
   */
  async findSendChat(
    organizationId: string,
    waId: string,
    customerId: string | null,
    crmNumberId = ''
  ) {
    return (
      (crmNumberId
        ? await this.findConversation(organizationId, waId, customerId, crmNumberId)
        : null) ??
      (await this.findConversation(organizationId, waId, customerId)) ??
      (customerId ? await findAdoptable(organizationId, waId, customerId) : null)
    );
  },

  /** To read: the chat of a client with this person, also when PodoCRM brings it. */
  async findClientChat(organizationId: string, waId: string, customerId: string | null) {
    const own = await this.findSendChat(organizationId, waId, customerId);
    if (own || !customerId) return own;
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
      if (await this.findConversation(organizationId, waId, customerId, crmNumberId)) continue;
      await prisma.whatsAppConversation.update({
        where: { id },
        data: { crmNumberId, customerId, clientKey: customerId },
      });
    }
  },

  /**
   * The chats of a PodoCRM number follow the client that its inbox was given to. One with a person
   * who has a chat there already stays where it is: two chats are never put together.
   */
  async moveCrmChats(organizationId: string, crmNumberId: string, customerId: string) {
    const ofNumber = { organizationId, crmNumberId };
    const before = await prisma.whatsAppConversation.findMany({
      where: { ...ofNumber, clientKey: { not: customerId } },
      distinct: ['clientKey'],
      select: { clientKey: true },
    });
    // One client at a time: a person has one chat in each, so no two can get the same key.
    for (const { clientKey } of before) {
      const taken = await prisma.whatsAppConversation.findMany({
        where: { ...ofNumber, clientKey: customerId },
        select: { waId: true },
      });
      await prisma.whatsAppConversation.updateMany({
        where: { ...ofNumber, clientKey, waId: { notIn: taken.map(({ waId }) => waId) } },
        data: { customerId, clientKey: customerId },
      });
    }
  },

  setAssignee(scope: ClientScope, id: string, assigneeId: string | null) {
    return prisma.whatsAppConversation.updateMany({
      where: ownedWhere(scope, 'whatsapp', { id }),
      data: { assigneeId, assignedAt: assigneeId ? new Date() : null },
    });
  },

  /** For whoever started a chat: it holds nothing but their message, and nobody has it. */
  async takeStarted(messageId: string, assigneeId: string) {
    await prisma.whatsAppConversation.updateMany({
      where: {
        assigneeId: null,
        messages: { some: { id: messageId }, every: { id: messageId } },
      },
      data: { assigneeId, assignedAt: new Date() },
    });
  },

  /** For whoever writes to their own lead; a person who has the chat already keeps it. */
  async takeUnassigned(id: string, assigneeId: string) {
    await prisma.whatsAppConversation.updateMany({
      where: { id, assigneeId: null },
      data: { assigneeId, assignedAt: new Date() },
    });
  },

  async addUnread(conversationId: string) {
    await prisma.whatsAppConversation.update({
      where: { id: conversationId },
      data: { unreadCount: { increment: 1 } },
    });
  },

  /** They called, or took our call: Meta opens its 24-hour window from then on. */
  async opensWindow(conversationId: string, at: Date) {
    await prisma.whatsAppConversation.updateMany({
      where: { id: conversationId, OR: [{ lastCallAt: null }, { lastCallAt: { lt: at } }] },
      data: { lastCallAt: at },
    });
  },

  /** Calls are no messages, so this is what was written last. */
  lastMessage(conversationId: string) {
    return prisma.whatsAppMessage.findFirst({
      where: { conversationId },
      orderBy: { timestamp: 'desc' },
      select: { body: true, timestamp: true },
    });
  },

  /** Puts a call of ours on top of its chat. */
  async addOutgoingCall(conversationId: string, at: Date) {
    await prisma.whatsAppConversation.update({
      where: { id: conversationId },
      data: { lastPreview: CALL_PREVIEW.outgoing, lastMessageAt: at },
    });
  },

  /** A call that nobody took. */
  async addMissedCall(conversationId: string) {
    await prisma.whatsAppConversation.update({
      where: { id: conversationId },
      data: {
        lastPreview: CALL_PREVIEW.missed,
        unreadCount: { increment: 1 },
        unreadCalls: { increment: 1 },
      },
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
      where: ownedWhere(scope, 'whatsapp', { id, ...(ownOnly ? { crmNumberId: '' } : {}) }),
      include: withNames,
    });
  },

  /**
   * The newest 500, oldest first. `forClient` leaves out what went through another client's number:
   * a chat from before each client had its own can hold both.
   */
  async listMessages(
    organizationId: string,
    conversationId: string,
    { forClient }: { forClient?: string | null } = {}
  ) {
    const hidden = forClient
      ? await otherClientsNumbers(organizationId, conversationId, forClient)
      : [];
    const newest = await prisma.whatsAppMessage.findMany({
      where: {
        organizationId,
        conversationId,
        // Old rows that never recorded their number stay.
        ...(hidden.length
          ? { OR: [{ phoneNumberId: null }, { phoneNumberId: { notIn: hidden } }] }
          : {}),
      },
      orderBy: { timestamp: 'desc' },
      take: 500,
    });
    return newest.reverse();
  },

  /** The newest 100 calls of a chat, oldest first. Only for a chat that was opened through its scope. */
  async listCalls(conversationId: string) {
    const newest = await prisma.whatsAppCall.findMany({
      where: { conversationId },
      select: {
        id: true,
        direction: true,
        status: true,
        startedAt: true,
        durationSec: true,
        answeredBy: { select: { name: true } },
        startedBy: { select: { name: true } },
        recordingAsked: true,
        recordingState: true,
        transcriptAsked: true,
        transcriptState: true,
        summary: true,
      },
      orderBy: { startedAt: 'desc' },
      take: 100,
    });
    return newest.reverse();
  },

  /** The number this person last wrote to, or called, in a chat. */
  async lastInboundNumber(conversationId: string): Promise<string | null> {
    const [message, call] = await Promise.all([
      prisma.whatsAppMessage.findFirst({
        where: { conversationId, direction: 'inbound', phoneNumberId: { not: null } },
        orderBy: { timestamp: 'desc' },
        select: { phoneNumberId: true, timestamp: true },
      }),
      prisma.whatsAppCall.findFirst({
        where: { conversationId, direction: 'inbound' },
        orderBy: { startedAt: 'desc' },
        select: { phoneNumberId: true, startedAt: true },
      }),
    ]);
    if (call && (!message || call.startedAt > message.timestamp)) return call.phoneNumberId;
    return message?.phoneNumberId ?? null;
  },

  /**
   * When this person last opened the 24-hour window of one of our numbers: they wrote to it, called
   * it, or took a call from it. Messages without a recorded number count.
   */
  async lastInboundAt(conversationId: string, phoneNumberId: string): Promise<Date | null> {
    const [message, theirCall, ourCall] = await Promise.all([
      prisma.whatsAppMessage.findFirst({
        where: {
          conversationId,
          direction: 'inbound',
          OR: [{ phoneNumberId }, { phoneNumberId: null }],
        },
        orderBy: { timestamp: 'desc' },
        select: { timestamp: true },
      }),
      prisma.whatsAppCall.findFirst({
        where: { conversationId, phoneNumberId, direction: 'inbound' },
        orderBy: { startedAt: 'desc' },
        select: { startedAt: true },
      }),
      prisma.whatsAppCall.findFirst({
        where: { conversationId, phoneNumberId, direction: 'outbound', answeredAt: { not: null } },
        orderBy: { startedAt: 'desc' },
        select: { answeredAt: true },
      }),
    ]);
    return [theirCall?.startedAt, ourCall?.answeredAt].reduce<Date | null>(
      (last, at) => latest(last, at ?? null),
      message?.timestamp ?? null
    );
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
    const customerId = input.customerId ?? null;
    // Such a message can come from PodoCRM and from Meta at once: addUnread counts it once stored.
    const counts = input.inbound && !crmNumberId;
    const existing = await this.findOrAdopt(input);
    if (existing) return addToChat(existing, input, counts);

    try {
      return await prisma.whatsAppConversation.create({
        data: {
          organizationId: input.organizationId,
          customerId,
          clientKey: clientKeyOf(customerId),
          waId: input.waId,
          crmNumberId,
          contactName: input.contactName ?? null,
          lastMessageAt: input.timestamp,
          lastInboundAt: input.inbound ? input.timestamp : null,
          lastPreview: input.preview.slice(0, 500),
          unreadCount: counts ? 1 : 0,
        },
      });
    } catch (error) {
      // Another message of the same person made the chat in between.
      if (!isDuplicate(error)) throw error;
      const made = await this.findOrAdopt(input);
      if (!made) throw error;
      return addToChat(made, input, counts);
    }
  },

  /** The chat a message belongs in. A client takes over its chat from before it had a client. */
  async findOrAdopt({
    organizationId,
    waId,
    customerId = null,
    crmNumberId = '',
  }: Pick<UpsertConversationInput, 'organizationId' | 'waId' | 'customerId' | 'crmNumberId'>) {
    const find = () => this.findConversation(organizationId, waId, customerId, crmNumberId);
    const known = await find();
    if (known || !customerId || crmNumberId) return known;
    const older = await findAdoptable(organizationId, waId, customerId);
    if (!older) return null;
    await prisma.whatsAppConversation
      .updateMany({
        where: { id: older.id, clientKey: '' },
        data: { customerId, clientKey: customerId },
      })
      .catch((error: unknown) => {
        if (!isDuplicate(error)) throw error;
      });
    return find();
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
      where: ownedWhere(scope, 'whatsapp', { id: conversationId }),
      data: { unreadCount: 0, unreadCalls: 0 },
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
