import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Prisma, SocialWebsiteVisitor } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';
import { socialSections } from '../../config/navigation';
import { WEBSITE_CHAT_BOT_NAME, WEBSITE_PLATFORM } from '../../config/website-chat';
import { extractBearerToken } from '../api-clients/api-key';
import { inboxAutoRepository, toAutoSettings } from '../inbox/inbox-auto.repository';
import { storeInbound } from '../inbox/store-inbound';
import { alertAboutChat } from '../notifications/chat-alert';
import type { SendMessageBody, StartConversationBody } from './website-chat.schema';
import { openingHours } from './website-hours';
import { newVisitorToken, visitorTokenHash, websiteKeyHash } from './website-key';

export interface WebsiteChannel {
  id: string;
  organizationId: string;
  customerId: string;
  /** The switch "Visitors can write". */
  active: boolean;
}

/** What the website's server gets for one message. */
export interface PublicMessage {
  id: string;
  from: 'team' | 'visitor';
  name: string | null;
  text: string;
  createdAt: string;
}

const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const HISTORY_MAX = 50;
const SEEN_EVERY_MS = 30_000;
/** A message gets its time just before it is stored, so a slower one can turn up behind a newer one. */
const LATE_MS = 2000;
const TOO_MANY = 'Too many messages. Please try again later.';

/** One answer for a wrong key, conversation or token, so none of them can be guessed step by step. */
const notFound = () => new HttpError(404, 'Not found');

/** Database errors can quote the visitor's words, so only their kind is logged. */
export function errorKind(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  return [name, code].filter((part) => typeof part === 'string').join(' ') || 'unknown error';
}

/** For extras that must never stop the visitor's message. */
async function quietly(what: string, work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (error) {
    console.error(`[website-chat] could not ${what}: ${errorKind(error)}`);
  }
}

async function hoursOf({ organizationId, customerId }: WebsiteChannel) {
  const row = await inboxAutoRepository.findSettings(organizationId, customerId);
  return openingHours(toAutoSettings(row), new Date());
}

/** The first message stored with this id: the one every repeat is answered with. */
async function firstStored(threadId: string, externalId: string) {
  const message = await prisma.socialInboxMessage.findFirst({
    where: { threadId, direction: 'inbound', externalId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, createdAt: true },
  });
  // Gone already: the chat was deleted while the message came in.
  if (!message) throw notFound();
  return message;
}

const toAnswer = (externalId: string, { createdAt }: { createdAt: Date }) => ({
  id: externalId,
  createdAt: createdAt.toISOString(),
});

function inboundOf(
  channel: WebsiteChannel,
  visitorId: string,
  message: { id: string; text: string },
  contactName: string | undefined
) {
  return {
    organizationId: channel.organizationId,
    customerId: channel.customerId,
    platform: WEBSITE_PLATFORM,
    kind: 'dm' as const,
    channelInternalId: channel.id,
    contactExternalId: visitorId,
    messageExternalId: message.id,
    body: message.text,
    contactName,
    needsReply: true,
  };
}

function transcriptNote({ page, transcript }: StartConversationBody): string {
  const lines = transcript.map(
    ({ from, text }) => `${from === 'visitor' ? 'Visitor' : 'Bot'}: ${text}`
  );
  return [`Before asking for the team${page ? `, on ${page}` : ''}:`, ...lines].join('\n');
}

const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] || null;

type MessageRow = Prisma.SocialInboxMessageGetPayload<{ select: typeof MESSAGE_FIELDS }>;
const MESSAGE_FIELDS = {
  id: true,
  externalId: true,
  direction: true,
  body: true,
  sentBy: true,
  senderName: true,
  createdAt: true,
} satisfies Prisma.SocialInboxMessageSelect;

function toPublicMessage(row: MessageRow): PublicMessage {
  const fromTeam = row.direction === 'outbound';
  return {
    // The visitor's browser knows its own messages by the id it gave them.
    id: fromTeam ? row.id : (row.externalId ?? row.id),
    from: fromTeam ? 'team' : 'visitor',
    name: fromTeam && row.sentBy !== 'auto' ? firstName(row.senderName) : null,
    text: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

export const websitePublicService = {
  /**
   * Which website is calling. Anything but a valid key of a live channel gets the same 404.
   * `evenOff` is for a visitor's own chat: reading and deleting it stays possible while the
   * channel is switched off.
   */
  async channelFromRequest(request: Request, evenOff = false): Promise<WebsiteChannel> {
    if (request.headers.has('origin')) {
      throw new HttpError(403, 'Call this from your server, never from a browser');
    }
    const keyHash = websiteKeyHash(extractBearerToken(request.headers.get('authorization')));
    if (!keyHash) throw notFound();
    const channel = await prisma.socialWebsiteChannel.findFirst({
      where: { keyHash, deletedAt: null, customer: { deletedAt: null } },
      select: { id: true, organizationId: true, customerId: true, active: true },
    });
    if (!channel || !(channel.active || evenOff)) throw notFound();
    return channel;
  },

  /** The conversation, for the holder of its own token who comes from its own website. */
  async visitorFromRequest(
    channel: WebsiteChannel,
    id: string,
    request: Request
  ): Promise<SocialWebsiteVisitor> {
    const tokenHash = visitorTokenHash(request.headers.get('x-visitor-token'));
    if (!tokenHash) throw notFound();
    const visitor = await prisma.socialWebsiteVisitor.findUnique({ where: { tokenHash } });
    if (!visitor || visitor.id !== id || visitor.channelId !== channel.id) throw notFound();
    return visitor;
  },

  async status(channel: WebsiteChannel) {
    return { active: true, ...(await hoursOf(channel)) };
  },

  async start(channel: WebsiteChannel, body: StartConversationBody) {
    const limit = `website-chat:start:${channel.id}`;
    await assertRateLimitOf(`${limit}:hour`, 60, HOUR, TOO_MANY);
    await assertRateLimitOf(`${limit}:day`, 500, DAY, TOO_MANY);

    const { open, hoursText } = await hoursOf(channel);
    const id = randomUUID();
    const { token, tokenHash } = newVisitorToken();
    const now = new Date();
    const contactName = body.name ?? `Website visitor ${id.slice(0, 4).toUpperCase()}`;
    let threadId: string;
    try {
      const stored = await storeInbound(inboundOf(channel, id, body.message, contactName));
      if (!stored) throw new Error('A new website chat was already stored');
      threadId = stored.threadId;
      await prisma.socialWebsiteVisitor.create({
        data: {
          id,
          channelId: channel.id,
          threadId,
          tokenHash,
          name: body.name,
          phone: body.phone,
          pagePath: body.page,
          language: body.lang,
          consentVersion: body.consentVersion,
          consentAt: now,
          lastSeenAt: now,
        },
      });
    } catch (error) {
      // Without the visitor's row nobody could read or delete the chat, so nothing may stay.
      await prisma.socialInboxThread.deleteMany({
        where: {
          organizationId: channel.organizationId,
          platform: WEBSITE_PLATFORM,
          externalId: id,
        },
      });
      throw error;
    }

    if (body.transcript.length > 0) {
      await quietly(
        'store the bot transcript',
        prisma.socialInboxNote.create({
          data: { threadId, authorName: WEBSITE_CHAT_BOT_NAME, body: transcriptNote(body) },
        })
      );
    }
    await quietly(
      'notify the team',
      alertAboutChat(
        {
          organizationId: channel.organizationId,
          customerId: channel.customerId,
          type: 'website_chat',
          // Nothing of the visitor in here: notifications stay when a chat is deleted.
          content: 'A website visitor is waiting for an answer.',
          link: `${socialSections.inbox.href}?thread=${threadId}`,
          email: false,
        },
        { isNew: true }
      )
    );
    const message = toAnswer(body.message.id, await firstStored(threadId, body.message.id));
    return { conversationId: id, visitorToken: token, message, open, hoursText };
  },

  /** `repeated`: this message was stored before, because its first answer got lost. */
  async send(channel: WebsiteChannel, visitor: SocialWebsiteVisitor, body: SendMessageBody) {
    if (visitor.endedAt) throw new HttpError(409, 'This chat has ended');
    if (!channel.active) throw new HttpError(503, 'The team chat is not available right now');
    const limit = `website-chat:send:${visitor.id}`;
    await assertRateLimitOf(`${limit}:minutes`, 20, 5 * 60, TOO_MANY);
    await assertRateLimitOf(`${limit}:day`, 200, DAY, TOO_MANY);

    const stored = await storeInbound(inboundOf(channel, visitor.id, body, body.name));
    if (stored && stored.threadId !== visitor.threadId) {
      // The chat was deleted a moment ago and this message made a new one nobody could reach.
      await prisma.socialInboxThread.deleteMany({ where: { id: stored.threadId } });
      throw notFound();
    }
    if (body.name || body.phone) {
      await prisma.socialWebsiteVisitor.updateMany({
        where: { id: visitor.id },
        data: { name: body.name, phone: body.phone },
      });
    }
    const first = await firstStored(visitor.threadId, body.id);
    const repeated = first.id !== stored?.messageId;
    if (stored && repeated) {
      // Two deliveries at the same moment: both looked for the message before either was stored.
      await prisma.socialInboxMessage.deleteMany({ where: { id: stored.messageId } });
    }
    return { message: toAnswer(body.id, first), repeated };
  },

  async poll(channel: WebsiteChannel, visitor: SocialWebsiteVisitor, after?: string) {
    await assertRateLimitOf(`website-chat:poll:${visitor.id}`, 60, 60, TOO_MANY);

    const now = new Date();
    if (now.getTime() - visitor.lastSeenAt.getTime() >= SEEN_EVERY_MS) {
      await prisma.socialWebsiteVisitor.updateMany({
        where: { id: visitor.id },
        data: { lastSeenAt: now },
      });
    }
    const [rows, { open }] = await Promise.all([
      prisma.socialInboxMessage.findMany({
        where: {
          threadId: visitor.threadId,
          ...(after ? { createdAt: { gte: new Date(Date.parse(after) - LATE_MS) } } : {}),
        },
        orderBy: { createdAt: after ? 'asc' : 'desc' },
        take: HISTORY_MAX,
        select: MESSAGE_FIELDS,
      }),
      hoursOf(channel),
    ]);
    if (!after) rows.reverse();
    return { messages: rows.map(toPublicMessage), ended: Boolean(visitor.endedAt), open };
  },

  async end({ id, threadId }: SocialWebsiteVisitor) {
    const { count } = await prisma.socialWebsiteVisitor.updateMany({
      where: { id, endedAt: null },
      data: { endedAt: new Date() },
    });
    if (count > 0) {
      await prisma.socialInboxThread.updateMany({
        where: { id: threadId },
        data: { status: 'closed', unread: false },
      });
      await quietly(
        'note the end of a chat',
        prisma.socialInboxNote.create({
          data: { threadId, authorName: 'Website chat', body: 'The visitor ended the chat.' },
        })
      );
    }
    return { ended: true };
  },

  /** The messages, notes, labels and the visitor's row go with the thread. */
  async remove({ threadId }: SocialWebsiteVisitor): Promise<void> {
    await prisma.socialInboxThread.deleteMany({ where: { id: threadId } });
  },
};
