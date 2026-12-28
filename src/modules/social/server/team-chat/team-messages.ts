import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { TEAM_MESSAGE_UNDO_MINUTES } from '../../config/team-chat';
import type { TeamChatListItem, TeamMessage, TeamPerson } from '../../types/team-chat';
import {
  chatFileResponse,
  chatFileService,
  hasFiles,
  messageFiles,
} from '../client-chat/chat-file.service';
import type { TeamUser } from './team-access';
import type { SendTeamMessageBody } from './team-chat.schema';

/*
 * Messages of direct chats, groups and team notes. Nothing here checks who may read a chat: the
 * two services do that first and pass a chat they checked.
 */

const PREVIEW_LENGTH = 140;

const messageSelect = {
  id: true,
  senderUserId: true,
  senderName: true,
  body: true,
  media: true,
  mentions: true,
  createdAt: true,
  deletedAt: true,
} satisfies Prisma.SocialTeamMessageSelect;

type MessageRow = Prisma.SocialTeamMessageGetPayload<{ select: typeof messageSelect }>;

/** A chat the caller checked, and the address its screens use: files open under it. */
export interface OpenChat {
  id: string;
  route: string;
}

/** Messages this person has not seen: newer than `since`, or all of them. */
export type UnreadFrom = { chatId: string; since: Date | null };

export function isDuplicate(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function mentionIds(value: Prisma.JsonValue): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

/** Active people of the workspace: everyone, or only these ids. */
export function activePeople(organizationId: string, ids?: string[]): Promise<TeamPerson[]> {
  return prisma.user.findMany({
    where: { organizationId, deletedAt: null, ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, name: true, role: true },
    orderBy: { name: 'asc' },
  });
}

/** Names also of people whose account was removed from this workspace. */
export async function peopleById(organizationId: string, ids: string[]) {
  const people = ids.length
    ? await prisma.user.findMany({
        where: { organizationId, id: { in: [...new Set(ids)] } },
        select: { id: true, name: true, role: true, deletedAt: true },
      })
    : [];
  return new Map(people.map((person) => [person.id, person]));
}

const undoLimit = () => new Date(Date.now() - TEAM_MESSAGE_UNDO_MINUTES * 60_000);

async function toMessages(
  user: TeamUser,
  chat: OpenChat,
  rows: MessageRow[]
): Promise<TeamMessage[]> {
  const people = await peopleById(
    user.organizationId,
    rows.flatMap((row) => mentionIds(row.mentions))
  );
  const limit = undoLimit();
  return rows.map((row) => ({
    id: row.id,
    sender: { id: row.senderUserId, name: row.senderName },
    text: row.body,
    files: messageFiles(row, chat.route),
    mentions: mentionIds(row.mentions).flatMap((id) => {
      const person = people.get(id);
      return person ? [{ id, name: person.name }] : [];
    }),
    removed: row.deletedAt !== null,
    canRemove:
      !user.impersonated &&
      row.senderUserId === user.id &&
      row.deletedAt === null &&
      row.createdAt >= limit,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function findTeamMessage(user: TeamUser, chatId: string, id: string) {
  const row = await prisma.socialTeamMessage.findFirst({
    where: { organizationId: user.organizationId, chatId, id },
    select: { id: true, senderUserId: true, createdAt: true, deletedAt: true },
  });
  if (!row) throw new HttpError(404, 'Message not found');
  return row;
}

/** A file somebody sent in this chat. Files of a message that was taken back are gone. */
export async function openTeamFile(
  user: TeamUser,
  chatId: string,
  messageId: string,
  index: string
): Promise<Response> {
  const message = await prisma.socialTeamMessage.findFirst({
    where: { organizationId: user.organizationId, chatId, id: messageId, deletedAt: null },
    select: { media: true },
  });
  return chatFileResponse(message, index);
}

/** Everything before this message, also when two have the same time. */
export function olderThan(edge: {
  id: string;
  createdAt: Date;
}): Prisma.SocialTeamMessageWhereInput {
  return {
    OR: [{ createdAt: { lt: edge.createdAt } }, { createdAt: edge.createdAt, id: { lt: edge.id } }],
  };
}

/** The newest `take` messages that match, oldest first. `more` when there are others. */
export async function newestMessages(
  user: TeamUser,
  chat: OpenChat,
  where: Prisma.SocialTeamMessageWhereInput,
  take: number
): Promise<{ messages: TeamMessage[]; more: boolean }> {
  const rows = await prisma.socialTeamMessage.findMany({
    where: { ...where, organizationId: user.organizationId, chatId: chat.id },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    select: messageSelect,
  });
  return {
    messages: await toMessages(user, chat, rows.slice(0, take).reverse()),
    more: rows.length > take,
  };
}

/** `mentionable`: who may read this chat. Any other id in the message is dropped. */
export async function createTeamMessage(
  user: TeamUser,
  chat: OpenChat,
  fileScope: string,
  mentionable: string[],
  body: SendTeamMessageBody
): Promise<TeamMessage> {
  const files = await chatFileService.resolve(
    { organizationId: user.organizationId, customerId: fileScope },
    body.files
  );
  const row = await prisma.socialTeamMessage.create({
    data: {
      organizationId: user.organizationId,
      chatId: chat.id,
      senderUserId: user.id,
      senderName: user.name.slice(0, 191),
      body: body.text,
      media: files,
      mentions: [...new Set(body.mentions)].filter((id) => mentionable.includes(id)),
    },
    select: messageSelect,
  });
  await prisma.socialTeamChat.updateMany({
    where: {
      id: chat.id,
      organizationId: user.organizationId,
      lastMessageAt: { lt: row.createdAt },
    },
    data: { lastMessageAt: row.createdAt },
  });
  const [message] = await toMessages(user, chat, [row]);
  return message!;
}

/** The writer takes a message back. The row stays, so others see that there was one. */
export async function removeTeamMessage(
  user: TeamUser,
  chatId: string,
  messageId: string
): Promise<void> {
  const message = await findTeamMessage(user, chatId, messageId);
  if (message.senderUserId !== user.id) {
    throw new HttpError(403, 'You can only remove your own messages.');
  }
  if (message.deletedAt) return;
  if (message.createdAt < undoLimit()) {
    throw new HttpError(
      409,
      `A message can only be removed in the first ${TEAM_MESSAGE_UNDO_MINUTES} minutes.`
    );
  }
  await prisma.socialTeamMessage.updateMany({
    where: { id: message.id, organizationId: user.organizationId, chatId, senderUserId: user.id },
    data: { deletedAt: new Date(), body: '', media: [], mentions: [] },
  });
}

/** Moves this person's marker forward to the message. It never moves back. */
export async function markTeamRead(
  user: TeamUser,
  chatId: string,
  messageId: string
): Promise<void> {
  const { createdAt } = await findTeamMessage(user, chatId, messageId);
  const key = { chatId, userId: user.id };
  const forward = () =>
    prisma.socialTeamChatMember.updateMany({
      where: { ...key, OR: [{ lastReadAt: null }, { lastReadAt: { lt: createdAt } }] },
      data: { lastReadAt: createdAt },
    });
  if ((await forward()).count > 0) return;
  try {
    // Only team notes get here without a row: for them it is nothing but a marker.
    await prisma.socialTeamChatMember.create({ data: { ...key, lastReadAt: createdAt } });
  } catch (error) {
    // The marker exists: it is already further, or another tab made it just now.
    if (!isDuplicate(error)) throw error;
    await forward();
  }
}

/** Unread messages of other people per chat, or only those that mention this person. */
export async function countTeamUnread(
  user: TeamUser,
  chats: UnreadFrom[],
  onlyMentions = false
): Promise<Map<string, number>> {
  if (chats.length === 0) return new Map();
  const counts = await prisma.socialTeamMessage.groupBy({
    by: ['chatId'],
    where: {
      organizationId: user.organizationId,
      senderUserId: { not: user.id },
      deletedAt: null,
      ...(onlyMentions ? { mentions: { array_contains: user.id } } : {}),
      OR: chats.map(({ chatId, since }) => ({
        chatId,
        ...(since ? { createdAt: { gt: since } } : {}),
      })),
    },
    _count: { _all: true },
  });
  return new Map(counts.map((row) => [row.chatId, row._count._all]));
}

export async function lastTeamMessages(organizationId: string, chatIds: string[]) {
  const newest = chatIds.length
    ? await prisma.socialTeamMessage.groupBy({
        by: ['chatId'],
        where: { organizationId, chatId: { in: chatIds } },
        _max: { createdAt: true },
      })
    : [];
  const edges = newest.flatMap(({ chatId, _max }) =>
    _max.createdAt ? [{ chatId, createdAt: _max.createdAt }] : []
  );
  if (edges.length === 0) return new Map<string, TeamChatListItem['last']>();
  const rows = await prisma.socialTeamMessage.findMany({
    where: { organizationId, OR: edges },
    orderBy: { id: 'asc' },
    select: {
      chatId: true,
      senderName: true,
      body: true,
      media: true,
      createdAt: true,
      deletedAt: true,
    },
  });
  return new Map<string, TeamChatListItem['last']>(
    rows.map((row) => [
      row.chatId,
      {
        senderName: row.senderName,
        text: row.deletedAt
          ? 'Message removed'
          : row.body.slice(0, PREVIEW_LENGTH) || (hasFiles(row.media) ? 'Sent a file' : ''),
        createdAt: row.createdAt.toISOString(),
      },
    ])
  );
}
