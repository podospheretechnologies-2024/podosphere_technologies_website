import { ApiError, apiFetch } from '@/shared/lib/fetcher';
import { SOCIAL_BASE_PATH } from '../config/navigation';
import { TEAM_MAX_MENTIONS } from '../config/team-chat';
import type { AgencyChatListItem, ChatMessage } from '../types/client-chat';
import type {
  AgencyChatPageWithNotes,
  ChatListRow,
  SendTeamMessageInput,
  TeamChatOverview,
  TeamChatPage,
  TeamMessage,
  TeamPerson,
} from '../types/team-chat';
import { AGENCY_CHAT_ROUTE, byTime, json, mergeEntries } from './client-chat.client';

export const TEAM_CHAT_ROUTE = '/api/social/team-chat';
export const TEAM_CHAT_UNREAD_ROUTE = `${TEAM_CHAT_ROUTE}/unread`;
export const CHAT_PAGE = `${SOCIAL_BASE_PATH}/client-chat`;

export const teamChatRoute = (chatId: string) => `${TEAM_CHAT_ROUTE}/${encodeURIComponent(chatId)}`;
export const clientChatRoute = (clientId: string) =>
  `${AGENCY_CHAT_ROUTE}/${encodeURIComponent(clientId)}`;
export const clientNotesRoute = (clientId: string) => `${clientChatRoute(clientId)}/notes`;
export const teamChatHref = (chatId: string) => `${CHAT_PAGE}?team=${encodeURIComponent(chatId)}`;
export const clientChatHref = (clientId: string) =>
  `${CHAT_PAGE}?chat=${encodeURIComponent(clientId)}`;

/* Requests */

export type NewTeamChat =
  { kind: 'DIRECT'; userId: string } | { kind: 'GROUP'; name: string; userIds: string[] };

export function createTeamChat(input: NewTeamChat): Promise<{ id: string }> {
  return apiFetch(TEAM_CHAT_ROUTE, json(input));
}

/** `route` is a team chat or the notes of a client. */
export async function sendTeamMessage(
  route: string,
  input: SendTeamMessageInput
): Promise<TeamMessage> {
  const { message } = await apiFetch<{ message: TeamMessage }>(route, json(input));
  return message;
}

export function removeTeamMessage(route: string, messageId: string): Promise<void> {
  return apiFetch(`${route}/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE' });
}

export function changeGroup(
  chatId: string,
  input: { name?: string; add?: string[]; remove?: string[] }
): Promise<{ chat: TeamChatPage['chat'] }> {
  return apiFetch(teamChatRoute(chatId), { ...json(input), method: 'PATCH' });
}

export function leaveGroup(chatId: string): Promise<void> {
  return apiFetch(teamChatRoute(chatId), { method: 'DELETE' });
}

/** The reader has no access to this chat, or not any more. */
export function isGone(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 404);
}

/* Messages and notes on screen */

/** What is loaded of a client's chat, without a gap: messages and notes from one time span. */
export type ClientChatState = Pick<
  AgencyChatPageWithNotes,
  'chatId' | 'messages' | 'notes' | 'hasMore' | 'olderFrom'
>;

export function withNewestClientPage(
  shown: ClientChatState | null,
  { chatId, messages, notes, hasMore, olderFrom }: ClientChatState
): ClientChatState {
  const page = { chatId, messages, notes, hasMore, olderFrom };
  if (!shown || (shown.chatId && shown.chatId !== chatId)) return page;
  const pageIds = new Set([...messages, ...notes].map((entry) => entry.id));
  const overlaps = [...shown.messages, ...shown.notes].some((entry) => pageIds.has(entry.id));
  // More than one page arrived since the last look: start over instead of hiding a gap.
  if (!overlaps && hasMore) return page;
  return {
    ...shown,
    chatId,
    messages: mergeEntries(shown.messages, messages),
    notes: mergeEntries(shown.notes, notes),
  };
}

export function withOlderClientPage(
  shown: ClientChatState,
  page: ClientChatState
): ClientChatState {
  return {
    ...shown,
    messages: mergeEntries(page.messages, shown.messages),
    notes: mergeEntries(page.notes, shown.notes),
    hasMore: page.hasMore,
    olderFrom: page.olderFrom,
  };
}

/** Where the next older page ends. */
export function olderCursor(shown: ClientChatState): string | undefined {
  return shown.olderFrom ?? clientChatEntries(shown)[0]?.id;
}

/** The same message after its writer took it back. */
export function asRemoved(messages: TeamMessage[], id: string): TeamMessage[] {
  return messages.map((message) =>
    message.id === id
      ? { ...message, removed: true, canRemove: false, text: '', files: [], mentions: [] }
      : message
  );
}

export type ClientChatEntry = { id: string; createdAt: string } & (
  { type: 'message'; message: ChatMessage } | { type: 'note'; note: TeamMessage }
);

/** Client messages and team notes in time order. */
export function clientChatEntries({
  messages,
  notes,
}: Pick<ClientChatState, 'messages' | 'notes'>): ClientChatEntry[] {
  return [
    ...messages.map((message) => ({
      type: 'message' as const,
      id: message.id,
      createdAt: message.createdAt,
      message,
    })),
    ...notes.map((note) => ({
      type: 'note' as const,
      id: note.id,
      createdAt: note.createdAt,
      note,
    })),
  ].sort(byTime);
}

/** Who wrote an entry and how it looks; entries with the same key in a row are one block. */
export function clientEntryRun(entry: ClientChatEntry): string {
  return entry.type === 'note'
    ? `note:${entry.note.sender.id}`
    : `${entry.message.from}:${entry.message.senderName}`;
}

export type TimelineRow<T> = {
  entry: T;
  /** Starts a new day. */
  startsDay: boolean;
  /** Starts a block of messages from one person. */
  startsRun: boolean;
};

export function toTimeline<T extends { createdAt: string }>(
  entries: T[],
  runOf: (entry: T) => string
): TimelineRow<T>[] {
  let day = '';
  let run = '';
  return entries.map((entry) => {
    const nextDay = new Date(entry.createdAt).toDateString();
    const nextRun = runOf(entry);
    const startsDay = nextDay !== day;
    const startsRun = startsDay || nextRun !== run;
    day = nextDay;
    run = nextRun;
    return { entry, startsDay, startsRun };
  });
}

/* The list of chats */

export type ChatFilter = 'all' | 'client' | 'team';

const lastAt = (row: ChatListRow) =>
  row.item.last?.createdAt ?? (row.type === 'team' ? row.item.createdAt : '');
export const rowTitle = (row: ChatListRow) =>
  row.type === 'client' ? row.item.clientName : row.item.title;
export const rowId = (row: ChatListRow) =>
  row.type === 'client' ? `client-${row.item.clientId}` : `team-${row.item.id}`;
const rowMentions = (row: ChatListRow) => row.type === 'client' && row.noteMentions > 0;

/** Clients, teammates and groups in one list: the last message or new group first, then by name. */
export function chatRows(
  clients: AgencyChatListItem[],
  overview: Pick<TeamChatOverview, 'chats' | 'noteMentions'> | undefined
): ChatListRow[] {
  const mentions = new Map(overview?.noteMentions.map((item) => [item.clientId, item.count]));
  const rows: ChatListRow[] = [
    ...clients.map((item) => ({
      type: 'client' as const,
      item,
      noteMentions: mentions.get(item.clientId) ?? 0,
    })),
    ...(overview?.chats ?? []).map((item) => ({ type: 'team' as const, item })),
  ];
  return rows.sort(
    (a, b) =>
      lastAt(b).localeCompare(lastAt(a)) ||
      Number(rowMentions(b)) - Number(rowMentions(a)) ||
      rowTitle(a).localeCompare(rowTitle(b))
  );
}

const plain = (text: string) => text.trim().toLowerCase();

export function filterChatRows(
  rows: ChatListRow[],
  filter: ChatFilter,
  search: string
): ChatListRow[] {
  const wanted = plain(search);
  return rows.filter(
    (row) =>
      (filter === 'all' || row.type === filter) &&
      (plain(rowTitle(row)).includes(wanted) || plain(row.item.last?.text ?? '').includes(wanted))
  );
}

export const peopleCount = (count: number) => (count === 1 ? '1 person' : `${count} people`);

/** Teammates found by name who have no chat in the list yet. */
export function peopleWithoutChat(
  people: TeamPerson[],
  chats: TeamChatOverview['chats'],
  search: string
): TeamPerson[] {
  const wanted = plain(search);
  if (!wanted) return [];
  const direct = new Set(chats.flatMap((chat) => (chat.kind === 'DIRECT' ? [chat.title] : [])));
  // The list knows a chat by its name only, so of two people with one name both stay reachable.
  const twice = (name: string) => people.filter((person) => person.name === name).length > 1;
  return people.filter(
    ({ name }) => plain(name).includes(wanted) && (!direct.has(name) || twice(name))
  );
}

/** The list with this id added, or without it when it was there. */
export function toggled(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id];
}

/* Mentions */

export type MentionPerson = { id: string; name: string };

/** The `@…` that is being typed at the caret, or null. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf('@');
  if (start < 0 || (start > 0 && !/[\s(]/.test(before[start - 1]!))) return null;
  const query = before.slice(start + 1);
  return query.includes('\n') ? null : { start, query };
}

/** People whose name, or a later part of it, starts with what was typed. */
export function matchPeople<P extends MentionPerson>(people: P[], query: string, max: number): P[] {
  const wanted = query.toLowerCase();
  return people
    .filter(({ name }) => {
      const full = name.toLowerCase();
      return full.startsWith(wanted) || full.includes(` ${wanted}`);
    })
    .slice(0, max);
}

/** Puts `@Name ` where the mention was being typed. */
export function insertMention(text: string, start: number, caret: number, name: string) {
  const head = `${text.slice(0, start)}@${name} `;
  return { text: head + text.slice(caret).replace(/^ /, ''), caret: head.length };
}

/** Splits a text at the `@Name`s of these people. */
export function mentionParts<P extends MentionPerson>(
  text: string,
  people: P[]
): { text: string; person?: P }[] {
  // The longest name first, so "@Ana Roy" is not read as "@Ana".
  const known = people.filter(({ name }) => name).sort((a, b) => b.name.length - a.name.length);
  const parts: { text: string; person?: P }[] = [];
  let end = 0;
  for (const { index } of text.matchAll(/@/g)) {
    if (index < end || (index > 0 && !/[\s(]/.test(text[index - 1]!))) continue;
    const person = known.find(
      ({ name }) =>
        text.startsWith(name, index + 1) &&
        !/^[\p{L}\p{N}_]/u.test(text.slice(index + 1 + name.length))
    );
    if (!person) continue;
    if (index > end) parts.push({ text: text.slice(end, index) });
    end = index + 1 + person.name.length;
    parts.push({ text: text.slice(index, end), person });
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

/** Ids to send. A name that two people share means the picked one, or both when it was typed. */
export function mentionedIds(text: string, people: MentionPerson[], picked: string[]): string[] {
  const names = new Set(mentionParts(text, people).flatMap(({ person }) => person?.name ?? []));
  const ids = [...names].flatMap((name) => {
    const same = people.filter((person) => person.name === name);
    const chosen = same.filter((person) => picked.includes(person.id));
    return (chosen.length > 0 ? chosen : same).map((person) => person.id);
  });
  return ids.slice(0, TEAM_MAX_MENTIONS);
}
