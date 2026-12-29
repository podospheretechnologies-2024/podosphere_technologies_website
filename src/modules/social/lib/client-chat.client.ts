import { apiFetch } from '@/shared/lib/fetcher';
import { uploadFile, type UploadOptions } from '@/shared/lib/upload';
import { CHAT_FILE_MAX_SIZE, CHAT_FILE_TYPES } from '../config/client-chat';
import type { ChatMessage, ChatPage, SendChatInput, UploadedChatFile } from '../types/client-chat';
import { UNSUPPORTED_FILE_HELP, unsupportedByName } from './unsupported-file';

export const PORTAL_CHAT_ROUTE = '/api/portal/chat';
export const PORTAL_CHAT_UNREAD_ROUTE = `${PORTAL_CHAT_ROUTE}/unread`;
export const AGENCY_CHAT_ROUTE = '/api/social/client-chat';

export const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export async function sendChat(route: string, input: SendChatInput): Promise<ChatMessage> {
  const { message } = await apiFetch<{ message: ChatMessage }>(route, json(input));
  return message;
}

export function markChatRead(route: string, messageId: string): Promise<void> {
  return apiFetch<void>(`${route}/read`, json({ messageId }));
}

export function loadOlderChat<T = ChatPage>(route: string, before: string): Promise<T> {
  return apiFetch<T>(`${route}?before=${encodeURIComponent(before)}`);
}

export function uploadChatFile(
  route: string,
  file: File,
  options?: UploadOptions
): Promise<UploadedChatFile> {
  return uploadFile<UploadedChatFile>(
    `${route}/files`,
    file,
    { 'X-File-Name': encodeURIComponent(file.name.toWellFormed()) },
    options
  );
}

/** Quick feedback in the browser; the server checks the real file content. */
export function chatFileProblem(file: File): string | null {
  if (unsupportedByName(file) === 'heic') return `${file.name}: ${UNSUPPORTED_FILE_HELP.heic}`;
  if (!(CHAT_FILE_TYPES as readonly string[]).includes(file.type)) {
    return `${file.name}: only images and PDF files can be sent.`;
  }
  if (file.size > CHAT_FILE_MAX_SIZE) return `${file.name}: the file is larger than 10 MB.`;
  return null;
}

/** One loaded stretch of a chat. `ChatPage` is one, and so are the team's own chats. */
export interface MessagePages<M> {
  chatId?: string;
  messages: M[];
  hasMore: boolean;
}

type Entry = { id: string; createdAt: string };

/** Same order as the server. */
export function byTime(a: Entry, b: Entry): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/** Both lists in time order. `fresh` has the newer state of an entry that is in both. */
export function mergeEntries<M extends Entry>(shown: M[], fresh: M[]): M[] {
  const ids = new Set(fresh.map((entry) => entry.id));
  return [...shown.filter((entry) => !ids.has(entry.id)), ...fresh].sort(byTime);
}

/** Adds the newest page to what is on screen. */
export function withNewestPage<M extends Entry>(
  shown: MessagePages<M> | null,
  page: MessagePages<M>
): MessagePages<M> {
  if (!shown || shown.messages.length === 0) return page;
  // The portal's address is the same for every client: another login in this browser is another chat.
  if (shown.chatId && shown.chatId !== page.chatId) return page;
  const pageIds = new Set(page.messages.map((message) => message.id));
  const overlaps = shown.messages.some((message) => pageIds.has(message.id));
  // More than one page arrived since the last look: start over instead of hiding a gap.
  if (!overlaps && page.hasMore) return page;
  return {
    chatId: page.chatId,
    messages: mergeEntries(shown.messages, page.messages),
    hasMore: shown.hasMore,
  };
}

/** Puts an older page in front of what is on screen. */
export function withOlderPage<M extends Entry>(
  shown: MessagePages<M>,
  page: MessagePages<M>
): MessagePages<M> {
  const known = new Set(shown.messages.map((message) => message.id));
  return {
    ...shown,
    messages: [...page.messages.filter((message) => !known.has(message.id)), ...shown.messages],
    hasMore: page.hasMore,
  };
}

/** Shows an own message at once, before the next look at the server. */
export function withSentMessage<M extends Entry>(
  shown: MessagePages<M> | null,
  message: M
): MessagePages<M> {
  if (!shown) return { messages: [message], hasMore: false };
  if (shown.messages.some((entry) => entry.id === message.id)) return shown;
  return { ...shown, messages: [...shown.messages, message] };
}
