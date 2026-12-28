import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { socialCustomerIdWhere, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { TEAM_NOTES_PER_PAGE } from '../../config/team-chat';
import type { AgencyChatPage, UploadedChatFile } from '../../types/client-chat';
import type { AgencyChatPageWithNotes, TeamChatOverview, TeamMessage } from '../../types/team-chat';
import { chatFileService, type ChatUpload } from '../client-chat/chat-file.service';
import type { ChatTenant } from '../client-chat/client-chat.service';
import { assertOwnSession, type TeamUser } from './team-access';
import type { SendTeamMessageBody } from './team-chat.schema';
import {
  activePeople,
  countTeamUnread,
  createTeamMessage,
  isDuplicate,
  markTeamRead,
  newestMessages,
  olderThan,
  openTeamFile,
  removeTeamMessage,
} from './team-messages';

/*
 * The team's private notes beside a client's chat. Callers checked `requireClient(id, 'inbox')`.
 * The client must never see them: nothing the client portal uses may import this folder, and only
 * the agency route puts notes next to the client's messages.
 */

type AgencyPage = Omit<AgencyChatPage, 'canManagePortal'>;
type PageWithNotes = Omit<AgencyChatPageWithNotes, 'canManagePortal'>;

/** Where an older page starts. */
interface PageStart {
  /** For the client's messages: only those before this one. Null when all are older. */
  messageId: string | null;
  createdAt: Date;
  /** Set when the page starts at a note. */
  noteId: string | null;
}

const tenantOf = ({ organizationId, customerId }: ChatTenant): ChatTenant => ({
  organizationId,
  customerId,
});

/** A file for a note cannot be sent to the client, and the other way around. */
const fileScope = ({ organizationId, customerId }: ChatTenant): ChatTenant => ({
  organizationId,
  customerId: `team-notes:${customerId}`,
});

const openNotes = (id: string, { customerId }: ChatTenant) => ({
  id,
  route: `/api/social/client-chat/${customerId}/notes`,
});

const notesOf = ({ organizationId, customerId }: ChatTenant) => ({
  organizationId,
  kind: 'CLIENT' as const,
  refKey: customerId,
});

/** Null until somebody writes the first note. */
const findNotesChat = (tenant: ChatTenant) =>
  prisma.socialTeamChat.findFirst({ where: notesOf(tenant), select: { id: true } });

async function requireNoteClient(tenant: ChatTenant): Promise<void> {
  const client = await prisma.socialCustomer.findFirst({
    where: { id: tenant.customerId, organizationId: tenant.organizationId, deletedAt: null },
    select: { id: true },
  });
  if (!client) throw new HttpError(404, 'Client not found');
}

async function requireNotesChat(tenant: ChatTenant): Promise<string> {
  await requireNoteClient(tenant);
  const chat = await findNotesChat(tenant);
  if (!chat) throw new HttpError(404, 'Message not found');
  return chat.id;
}

async function openNotesChat(user: TeamUser, tenant: ChatTenant): Promise<string> {
  const existing = await findNotesChat(tenant);
  if (existing) return existing.id;
  try {
    const chat = await prisma.socialTeamChat.create({
      data: { ...notesOf(tenant), customerId: tenant.customerId, createdById: user.id },
      select: { id: true },
    });
    return chat.id;
  } catch (error) {
    // Somebody else wrote the first note just now.
    const other = isDuplicate(error) ? await findNotesChat(tenant) : null;
    if (!other) throw error;
    return other.id;
  }
}

/** Who may read the notes of this client: the same people as `requireClient(id, 'inbox')`. */
async function noteReaders(tenant: ChatTenant): Promise<{ id: string; name: string }[]> {
  const [people, access] = await Promise.all([
    activePeople(tenant.organizationId),
    prisma.socialClientMember.findMany({
      where: tenantOf(tenant),
      select: { userId: true, permissions: true },
    }),
  ]);
  const allowed = new Set(
    access
      .filter((row) => Array.isArray(row.permissions) && row.permissions.includes('inbox'))
      .map((row) => row.userId)
  );
  return people
    .filter((person) => person.role !== 'MEMBER' || allowed.has(person.id))
    .map(({ id, name }) => ({ id, name }));
}

export const teamNotesService = {
  /** `before` is a client message or a note (`olderFrom` of the last page). */
  async pageStart(tenant: ChatTenant, before: string | null): Promise<PageStart | null> {
    if (!before) return null;
    const message = await prisma.socialClientMessage.findFirst({
      where: { ...tenantOf(tenant), id: before },
      select: { createdAt: true },
    });
    if (message) return { messageId: before, createdAt: message.createdAt, noteId: null };

    const chat = await findNotesChat(tenant);
    const note = chat
      ? await prisma.socialTeamMessage.findFirst({
          where: { organizationId: tenant.organizationId, chatId: chat.id, id: before },
          select: { createdAt: true },
        })
      : null;
    if (!note) throw new HttpError(404, 'Message not found');
    const next = await prisma.socialClientMessage.findFirst({
      where: { ...tenantOf(tenant), createdAt: { gte: note.createdAt } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    return { messageId: next?.id ?? null, createdAt: note.createdAt, noteId: before };
  },

  /**
   * Adds the notes from the time span of this page. With more notes than one page takes, the page
   * ends at the oldest note it can hold: older messages move to the next page together with the
   * notes between them, so nothing is left out without `hasMore` saying so.
   */
  async addNotes(
    user: TeamUser,
    tenant: ChatTenant,
    page: AgencyPage,
    start: PageStart | null
  ): Promise<PageWithNotes> {
    // A client message can arrive between the two queries of an older page.
    const messages = start?.noteId
      ? page.messages.filter((message) => message.createdAt < start.createdAt.toISOString())
      : page.messages;
    const [chat, readers] = await Promise.all([findNotesChat(tenant), noteReaders(tenant)]);

    const span: Prisma.SocialTeamMessageWhereInput[] = [];
    if (start?.noteId) span.push(olderThan({ id: start.noteId, createdAt: start.createdAt }));
    else if (start) span.push({ createdAt: { lt: start.createdAt } });
    if (page.hasMore && messages[0]) {
      span.push({ createdAt: { gte: new Date(messages[0].createdAt) } });
    }
    const notes = chat
      ? await newestMessages(user, openNotes(chat.id, tenant), { AND: span }, TEAM_NOTES_PER_PAGE)
      : { messages: [], more: false };

    const oldestNote = notes.more ? notes.messages[0]! : null;
    const shown = oldestNote
      ? messages.filter((message) => message.createdAt >= oldestNote.createdAt)
      : messages;
    const hasMore = page.hasMore || notes.more;
    return {
      ...page,
      messages: shown,
      hasMore,
      notes: notes.messages,
      notePeople: readers.filter((person) => person.id !== user.id),
      olderFrom: hasMore ? (oldestNote?.id ?? shown[0]?.id ?? null) : null,
    };
  },

  async send(user: TeamUser, tenant: ChatTenant, body: SendTeamMessageBody): Promise<TeamMessage> {
    assertOwnSession(user);
    await requireNoteClient(tenant);
    const [chatId, readers] = await Promise.all([openNotesChat(user, tenant), noteReaders(tenant)]);
    const mentionable = readers.map((person) => person.id);
    return createTeamMessage(
      user,
      openNotes(chatId, tenant),
      fileScope(tenant).customerId,
      mentionable,
      body
    );
  },

  async upload(user: TeamUser, tenant: ChatTenant, input: ChatUpload): Promise<UploadedChatFile> {
    assertOwnSession(user);
    await requireNoteClient(tenant);
    return chatFileService.upload(fileScope(tenant), input);
  },

  async file(
    user: TeamUser,
    tenant: ChatTenant,
    messageId: string,
    index: string
  ): Promise<Response> {
    return openTeamFile(user, await requireNotesChat(tenant), messageId, index);
  },

  async markRead(user: TeamUser, tenant: ChatTenant, messageId: string): Promise<void> {
    // The screen calls this by itself. Looking as someone else must not change what they have read.
    if (user.impersonated) return;
    await markTeamRead(user, await requireNotesChat(tenant), messageId);
  },

  async removeMessage(user: TeamUser, tenant: ChatTenant, messageId: string): Promise<void> {
    assertOwnSession(user);
    await removeTeamMessage(user, await requireNotesChat(tenant), messageId);
  },

  /** Clients in scope with unread notes that mention this person. */
  async mentions(user: TeamUser, scope: ClientScope): Promise<TeamChatOverview['noteMentions']> {
    const clients = await prisma.socialCustomer.findMany({
      where: {
        organizationId: scope.organizationId,
        deletedAt: null,
        ...socialCustomerIdWhere(scope),
      },
      select: { id: true },
    });
    const chats = clients.length
      ? await prisma.socialTeamChat.findMany({
          where: {
            organizationId: scope.organizationId,
            kind: 'CLIENT',
            refKey: { in: clients.map((client) => client.id) },
          },
          select: { id: true, refKey: true },
        })
      : [];
    if (chats.length === 0) return [];
    const reads = await prisma.socialTeamChatMember.findMany({
      where: { userId: user.id, chatId: { in: chats.map((chat) => chat.id) } },
      select: { chatId: true, lastReadAt: true },
    });
    const seen = new Map(reads.map((read) => [read.chatId, read.lastReadAt]));
    const counts = await countTeamUnread(
      user,
      chats.map(({ id }) => ({ chatId: id, since: seen.get(id) ?? null })),
      true
    );
    return chats.flatMap(({ id, refKey }) => {
      const count = counts.get(id);
      return count && refKey ? [{ clientId: refKey, count }] : [];
    });
  },
};
