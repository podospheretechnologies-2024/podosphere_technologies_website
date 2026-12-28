import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { CHAT_PAGE_SIZE } from '../../config/client-chat';
import { TEAM_GROUP_MAX_MEMBERS } from '../../config/team-chat';
import type { UploadedChatFile } from '../../types/client-chat';
import type {
  TeamChatListItem,
  TeamChatMemberItem,
  TeamChatOverview,
  TeamChatPage,
  TeamMessage,
} from '../../types/team-chat';
import { chatFileService, type ChatUpload } from '../client-chat/chat-file.service';
import { assertOwnSession, type TeamUser } from './team-access';
import type {
  CreateTeamChatBody,
  SendTeamMessageBody,
  UpdateTeamChatBody,
} from './team-chat.schema';
import {
  activePeople,
  countTeamUnread,
  createTeamMessage,
  findTeamMessage,
  isDuplicate,
  lastTeamMessages,
  markTeamRead,
  newestMessages,
  olderThan,
  openTeamFile,
  peopleById,
  removeTeamMessage,
} from './team-messages';

/*
 * Direct chats and groups. Only their members can open them: there is no way in for an owner, an
 * admin or a platform admin, and everybody else gets the answer of a chat that does not exist.
 * A person who is added back to a group sees all of it again, also what was written in between.
 */

type MemberChat = Omit<TeamChatPage['chat'], 'canManage'>;
type People = Awaited<ReturnType<typeof peopleById>>;

/** Team notes (CLIENT) are in the same table and must never be opened as a chat. */
const chatWhere = (user: TeamUser) => ({
  organizationId: user.organizationId,
  kind: { in: ['DIRECT' as const, 'GROUP' as const] },
  deletedAt: null,
});

/** Files of one chat cannot be used in another chat or in a client chat. */
const fileScope = (chatId: string) => `team-chat:${chatId}`;

const openChat = (id: string) => ({ id, route: `/api/social/team-chat/${id}` });

function toMember(userId: string, isAdmin: boolean, people: People): TeamChatMemberItem {
  const person = people.get(userId);
  return {
    id: userId,
    name: person?.name ?? 'Former teammate',
    role: person?.role ?? 'MEMBER',
    isAdmin,
    gone: !person || person.deletedAt !== null,
  };
}

function titleOf(
  user: TeamUser,
  chat: { kind: string; name: string | null },
  members: { id: string; name: string }[]
): string {
  if (chat.kind === 'GROUP') return chat.name ?? 'Group';
  return members.find((member) => member.id !== user.id)?.name ?? 'Former teammate';
}

/** The chat and the people in it, when this person is one of them. */
async function requireMemberChat(user: TeamUser, chatId: string): Promise<MemberChat> {
  assertOwnSession(user);
  const [chat, rows] = await Promise.all([
    prisma.socialTeamChat.findFirst({
      where: { ...chatWhere(user), id: chatId },
      select: { id: true, kind: true, name: true },
    }),
    prisma.socialTeamChatMember.findMany({
      where: { chatId, leftAt: null },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
      select: { userId: true, isAdmin: true },
    }),
  ]);
  if (!chat || chat.kind === 'CLIENT' || !rows.some((row) => row.userId === user.id)) {
    throw new HttpError(404, 'Chat not found');
  }
  const people = await peopleById(
    user.organizationId,
    rows.map((row) => row.userId)
  );
  const members = rows.map((row) => toMember(row.userId, row.isAdmin, people));
  if (chat.kind === 'GROUP' && !members.some((member) => member.isAdmin && !member.gone)) {
    // The last admin left: the member who is in the group the longest takes over. Worked out on
    // every read, so two people leaving at once cannot leave a group nobody can manage.
    const next = members.find((member) => !member.gone);
    if (next) next.isAdmin = true;
  }
  return { id: chat.id, kind: chat.kind, title: titleOf(user, chat, members), members };
}

const isAdmin = (user: TeamUser, chat: MemberChat) =>
  chat.kind === 'GROUP' && chat.members.some((member) => member.id === user.id && member.isAdmin);

const withRights = (user: TeamUser, chat: MemberChat): TeamChatPage['chat'] => ({
  ...chat,
  canManage: isAdmin(user, chat),
});

async function requireActive(user: TeamUser, ids: string[]): Promise<void> {
  if ((await activePeople(user.organizationId, ids)).length !== ids.length) {
    throw new HttpError(404, 'Person not found');
  }
}

function assertGroupSize(count: number): void {
  if (count > TEAM_GROUP_MAX_MEMBERS) {
    throw new HttpError(400, `A group can have up to ${TEAM_GROUP_MAX_MEMBERS} people.`);
  }
}

/** This person's chats, the latest first, and from when messages count as unread. */
async function memberChats(user: TeamUser) {
  if (user.impersonated) return [];
  const mine = await prisma.socialTeamChatMember.findMany({
    where: { userId: user.id, leftAt: null },
    select: { chatId: true, joinedAt: true, lastReadAt: true },
  });
  if (mine.length === 0) return [];
  const since = new Map(
    mine.map(({ chatId, joinedAt, lastReadAt }) => [
      chatId,
      lastReadAt && lastReadAt > joinedAt ? lastReadAt : joinedAt,
    ])
  );
  const chats = await prisma.socialTeamChat.findMany({
    where: { ...chatWhere(user), id: { in: [...since.keys()] } },
    orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
    select: { id: true, kind: true, name: true, createdAt: true },
  });
  return chats.map((chat) => ({ ...chat, chatId: chat.id, since: since.get(chat.id)! }));
}

async function listChats(user: TeamUser): Promise<TeamChatListItem[]> {
  const chats = await memberChats(user);
  if (chats.length === 0) return [];
  const ids = chats.map((chat) => chat.id);
  const [rows, unread, mentions, last] = await Promise.all([
    prisma.socialTeamChatMember.findMany({
      where: { chatId: { in: ids }, leftAt: null },
      select: { chatId: true, userId: true },
    }),
    countTeamUnread(user, chats),
    countTeamUnread(user, chats, true),
    lastTeamMessages(user.organizationId, ids),
  ]);
  const people = await peopleById(
    user.organizationId,
    rows.map((row) => row.userId)
  );
  const members = new Map<string, TeamChatMemberItem[]>();
  for (const row of rows) {
    const list = members.get(row.chatId) ?? [];
    members.set(row.chatId, [...list, toMember(row.userId, false, people)]);
  }
  return chats.flatMap((chat) => {
    const latest = last.get(chat.id) ?? null;
    if (chat.kind === 'CLIENT' || (chat.kind === 'DIRECT' && !latest)) return [];
    const inChat = members.get(chat.id) ?? [];
    return [
      {
        id: chat.id,
        kind: chat.kind,
        title: titleOf(user, chat, inChat),
        memberCount: inChat.length,
        unread: unread.get(chat.id) ?? 0,
        mentioned: mentions.has(chat.id),
        createdAt: chat.createdAt.toISOString(),
        last: latest,
      },
    ];
  });
}

async function openDirect(user: TeamUser, userId: string): Promise<string> {
  if (userId === user.id) throw new HttpError(400, 'Pick someone else to write to.');
  await requireActive(user, [userId]);
  const pair = {
    organizationId: user.organizationId,
    kind: 'DIRECT' as const,
    refKey: [user.id, userId].sort().join(':'),
  };
  const find = () => prisma.socialTeamChat.findFirst({ where: pair, select: { id: true } });
  const existing = await find();
  if (existing) return existing.id;
  try {
    const chat = await prisma.socialTeamChat.create({
      data: {
        ...pair,
        createdById: user.id,
        members: { create: [{ userId: user.id }, { userId }] },
      },
      select: { id: true },
    });
    return chat.id;
  } catch (error) {
    // The other person opened the same chat just now.
    const other = isDuplicate(error) ? await find() : null;
    if (!other) throw error;
    return other.id;
  }
}

async function createGroup(user: TeamUser, name: string, userIds: string[]): Promise<string> {
  const others = [...new Set(userIds)].filter((id) => id !== user.id);
  if (others.length === 0) throw new HttpError(400, 'Pick at least one person');
  assertGroupSize(others.length + 1);
  await requireActive(user, others);
  const chat = await prisma.socialTeamChat.create({
    data: {
      organizationId: user.organizationId,
      kind: 'GROUP',
      name,
      createdById: user.id,
      members: {
        create: [{ userId: user.id, isAdmin: true }, ...others.map((userId) => ({ userId }))],
      },
    },
    select: { id: true },
  });
  return chat.id;
}

export const teamChatService = {
  /** Without the mentions in team notes, which belong to the clients in scope. */
  async overview(user: TeamUser): Promise<Omit<TeamChatOverview, 'noteMentions'>> {
    const [people, chats] = await Promise.all([
      user.impersonated ? [] : activePeople(user.organizationId),
      listChats(user),
    ]);
    return {
      me: { id: user.id, name: user.name, role: user.role },
      people: people.filter((person) => person.id !== user.id),
      chats,
    };
  },

  async unread(user: TeamUser): Promise<number> {
    const counts = await countTeamUnread(user, await memberChats(user));
    return [...counts.values()].reduce((sum, count) => sum + count, 0);
  },

  async create(user: TeamUser, body: CreateTeamChatBody): Promise<string> {
    assertOwnSession(user);
    return body.kind === 'DIRECT'
      ? openDirect(user, body.userId)
      : createGroup(user, body.name, body.userIds);
  },

  async getPage(user: TeamUser, chatId: string, before?: string | null): Promise<TeamChatPage> {
    const chat = await requireMemberChat(user, chatId);
    const edge = before ? await findTeamMessage(user, chatId, before) : null;
    const older = edge ? olderThan(edge) : {};
    const page = await newestMessages(user, openChat(chatId), older, CHAT_PAGE_SIZE);
    return { chat: withRights(user, chat), messages: page.messages, hasMore: page.more };
  },

  async send(user: TeamUser, chatId: string, body: SendTeamMessageBody): Promise<TeamMessage> {
    const chat = await requireMemberChat(user, chatId);
    const here = chat.members.filter((member) => !member.gone).map((member) => member.id);
    if (chat.kind === 'DIRECT' && here.length < 2) {
      throw new HttpError(409, `${chat.title} no longer has an account in this workspace.`);
    }
    return createTeamMessage(user, openChat(chatId), fileScope(chatId), here, body);
  },

  async upload(user: TeamUser, chatId: string, input: ChatUpload): Promise<UploadedChatFile> {
    await requireMemberChat(user, chatId);
    return chatFileService.upload(
      { organizationId: user.organizationId, customerId: fileScope(chatId) },
      input
    );
  },

  async file(user: TeamUser, chatId: string, messageId: string, index: string): Promise<Response> {
    await requireMemberChat(user, chatId);
    return openTeamFile(user, chatId, messageId, index);
  },

  async markRead(user: TeamUser, chatId: string, messageId: string): Promise<void> {
    await requireMemberChat(user, chatId);
    await markTeamRead(user, chatId, messageId);
  },

  async removeMessage(user: TeamUser, chatId: string, messageId: string): Promise<void> {
    await requireMemberChat(user, chatId);
    await removeTeamMessage(user, chatId, messageId);
  },

  /** Rename a group, add and remove people. */
  async update(
    user: TeamUser,
    chatId: string,
    body: UpdateTeamChatBody
  ): Promise<TeamChatPage['chat']> {
    const chat = await requireMemberChat(user, chatId);
    if (chat.kind !== 'GROUP') throw new HttpError(409, 'Only a group can be changed.');
    if (!isAdmin(user, chat)) throw new HttpError(403, 'Only a group admin can change the group.');
    if (body.remove.includes(user.id)) {
      throw new HttpError(400, 'Leave the group instead of removing yourself.');
    }
    const current = new Set(chat.members.map((member) => member.id));
    const add = [...new Set(body.add)].filter((id) => !current.has(id));
    const remove = [...new Set(body.remove)].filter((id) => current.has(id));
    if (add.length > 0) {
      assertGroupSize(current.size - remove.length + add.length);
      await requireActive(user, add);
    }

    const now = new Date();
    await prisma.$transaction([
      // Always first, also without a new name: it locks the group, so that two changes at once
      // wait for each other and do not deadlock on the member rows.
      prisma.socialTeamChat.updateMany({
        where: { ...chatWhere(user), id: chatId },
        data: { kind: 'GROUP', name: body.name },
      }),
      prisma.socialTeamChatMember.updateMany({
        where: { chatId, userId: { in: remove }, leftAt: null },
        data: { leftAt: now, isAdmin: false },
      }),
      prisma.socialTeamChatMember.updateMany({
        where: { chatId, userId: { in: add }, leftAt: { not: null } },
        data: { leftAt: null, joinedAt: now, isAdmin: false },
      }),
      prisma.socialTeamChatMember.createMany({
        data: add.map((userId) => ({ chatId, userId })),
        skipDuplicates: true,
      }),
    ]);
    return withRights(user, await requireMemberChat(user, chatId));
  },

  async leave(user: TeamUser, chatId: string): Promise<void> {
    const chat = await requireMemberChat(user, chatId);
    if (chat.kind !== 'GROUP') throw new HttpError(409, 'Only a group can be left.');
    await prisma.socialTeamChatMember.updateMany({
      where: { chatId, userId: user.id, leftAt: null },
      data: { leftAt: new Date(), isAdmin: false },
    });
  },
};
