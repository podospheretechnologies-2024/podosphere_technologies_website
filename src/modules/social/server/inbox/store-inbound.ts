import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { InboxKind } from '../../config/inbox';
import type { InboxMediaItem } from '../../types/inbox';
import { DIRECT_BY_PERSON } from '@/shared/server/own-scope';
import { assignNew } from '../assign/assign-engine';
import { UNSENT_TEXT } from './dm-text';
import { slaChangeForInbound } from './inbox-sla';
import { DEFAULT_INBOX_SLA_HOURS } from './inbox.schema';

export function slaDueFromNow(hours = DEFAULT_INBOX_SLA_HOURS): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

/** One message from a person, whatever service it came through. */
export interface InboundMessage {
  organizationId: string;
  customerId: string | null;
  platform: string;
  kind: InboxKind;
  /** The account that received it (Page id, Instagram account id, phone number id). */
  channelInternalId: string;
  /** The person's id there; one chat per person and platform. */
  contactExternalId: string;
  /** The message or comment id, used to skip a repeated delivery. */
  messageExternalId: string | null;
  /** Comments: the post it was written under. */
  postExternalId?: string | null;
  body: string;
  /** Pictures, videos and files that came with it. */
  media?: InboxMediaItem[];
  /** When the person sent it, if the service says so. Defaults to now. */
  sentAt?: Date | null;
  /** Short version for the list, when the body holds long links. */
  preview?: string;
  /** Name that came with the message. */
  contactName?: string | null;
  /** Looks the name up; only called for a person who is new to us. */
  lookUpName?: () => Promise<string | null>;
  /** False for reactions such as an emoji comment: kept, but no answer is owed. */
  needsReply: boolean;
}

/** The `media` column, left empty for a message that is only text. */
export function mediaColumn(media: InboxMediaItem[] | undefined): {
  media?: Prisma.InputJsonArray;
} {
  return media?.length ? { media: media.map(({ type, url, name }) => ({ type, url, name })) } : {};
}

export interface StoredInbound {
  threadId: string;
  messageId: string;
  /** True when this comment id was stored before with another text: the person edited it. */
  edited: boolean;
}

/**
 * Saves an incoming message on the person's chat. Returns null when it was already stored: services
 * deliver a webhook again when our answer was slow or lost.
 */
export async function storeInbound(input: InboundMessage): Promise<StoredInbound | null> {
  const { organizationId, platform, contactExternalId: externalId } = input;
  const existing = await prisma.socialInboxThread.findUnique({
    where: { organizationId_platform_externalId: { organizationId, platform, externalId } },
    select: {
      id: true,
      lastDirection: true,
      firstResponseAt: true,
      slaDueAt: true,
      takenByMember: true,
    },
  });

  let edited = false;
  if (existing && input.messageExternalId) {
    const where = {
      threadId: existing.id,
      direction: 'inbound',
      externalId: input.messageExternalId,
    };
    // An edited comment keeps its id, and the new text is still worth storing.
    const stored = await prisma.socialInboxMessage.findFirst({
      where: input.kind === 'comment' ? { ...where, body: input.body } : where,
      select: { id: true },
    });
    if (stored) return null;
    if (input.kind === 'comment') {
      edited = Boolean(await prisma.socialInboxMessage.findFirst({ where, select: { id: true } }));
    }
  }

  // A member who sees only their own could otherwise take public comments, and with them the direct
  // messages that these people write later.
  const newChat =
    existing?.takenByMember && input.kind === 'dm'
      ? !(await prisma.socialInboxMessage.findFirst({
          where: { threadId: existing.id, ...DIRECT_BY_PERSON },
          select: { id: true },
        }))
      : false;

  const knownName =
    input.contactName ?? (existing || !input.lookUpName ? null : await input.lookUpName());
  const now = new Date();
  const latest = {
    lastPreview: (input.preview ?? input.body).slice(0, 500),
    lastMessageAt: now,
    lastDirection: 'inbound',
    kind: input.kind,
    channelInternalId: input.channelInternalId,
    unread: true,
  };
  const thread = await prisma.socialInboxThread.upsert({
    where: { organizationId_platform_externalId: { organizationId, platform, externalId } },
    create: {
      ...latest,
      organizationId,
      customerId: input.customerId,
      platform,
      externalId,
      contactName: knownName ?? externalId,
      slaDueAt: input.needsReply ? slaDueFromNow() : null,
    },
    update: {
      ...latest,
      status: 'open',
      // A hidden or deleted comment says nothing about what the person writes next.
      ...(edited ? {} : { hiddenAt: null, closedAt: null }),
      ...(knownName ? { contactName: knownName } : {}),
      ...(newChat ? { assigneeId: null, assignedAt: null, takenByMember: false } : {}),
      ...slaChangeForInbound(existing, input.needsReply, slaDueFromNow()),
    },
  });
  const message = await prisma.socialInboxMessage.create({
    data: {
      threadId: thread.id,
      direction: 'inbound',
      kind: input.kind,
      body: input.body,
      externalId: input.messageExternalId,
      ...mediaColumn(input.media),
      postExternalId: input.postExternalId ?? null,
      // Meta may send the time of the comment with an edit too. The new text must be the newest.
      ...(input.sentAt && input.sentAt < now && !edited ? { createdAt: input.sentAt } : {}),
    },
  });
  // Comments wait for whoever looks after the posts. Nobody waits for this: it never throws.
  if (input.kind === 'dm') {
    void assignNew({ kind: 'thread', id: thread.id, customerId: thread.customerId });
  }
  return { threadId: thread.id, messageId: message.id, edited };
}

/** A Facebook comment was hidden or deleted, by the person or by the Page: no answer goes out. */
export async function markCommentHidden(
  organizationId: string,
  platform: string,
  commentExternalId: string,
  hidden: boolean
): Promise<void> {
  await prisma.socialInboxMessage.updateMany({
    where: {
      externalId: commentExternalId,
      direction: 'inbound',
      thread: { organizationId, platform },
    },
    data: { hiddenAt: hidden ? new Date() : null },
  });
}

export { UNSENT_TEXT };

/** The person took a message back. Meta asks us to drop its text and pictures too; the chat keeps a marker. */
export async function forgetUnsent(
  organizationId: string,
  platform: string,
  messageExternalId: string
): Promise<void> {
  const message = await prisma.socialInboxMessage.findFirst({
    where: {
      externalId: messageExternalId,
      direction: 'inbound',
      thread: { organizationId, platform },
    },
    select: { id: true, body: true, threadId: true },
  });
  if (!message) return;
  await prisma.socialInboxMessage.update({
    where: { id: message.id },
    data: { body: UNSENT_TEXT, media: Prisma.DbNull },
  });
  await prisma.socialInboxThread.updateMany({
    where: { id: message.threadId, lastPreview: message.body.slice(0, 500) },
    data: { lastPreview: UNSENT_TEXT },
  });
}

/** Meta gives seconds in some webhooks and milliseconds in others. */
export function metaTime(value: unknown): Date | null {
  const time = Number(value);
  if (!(time > 0)) return null;
  return new Date(time > 1e12 ? time : time * 1000);
}
