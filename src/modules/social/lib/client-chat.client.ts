import { apiFetch } from '@/shared/lib/fetcher';
import { CHAT_FILE_MAX_SIZE, CHAT_FILE_TYPES } from '../config/client-chat';
import type {
  ChatMessage,
  ChatPage,
  SendChatInput,
  UploadedChatFile,
} from '../types/client-chat';

export const PORTAL_CHAT_ROUTE = '/api/portal/chat';
export const PORTAL_CHAT_UNREAD_ROUTE = `${PORTAL_CHAT_ROUTE}/unread`;
export const AGENCY_CHAT_ROUTE = '/api/social/client-chat';

const json = (body: unknown): RequestInit => ({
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

export function loadOlderChat(route: string, before: string): Promise<ChatPage> {
  return apiFetch<ChatPage>(`${route}?before=${encodeURIComponent(before)}`);
}

export function uploadChatFile(route: string, file: File): Promise<UploadedChatFile> {
  return apiFetch<UploadedChatFile>(`${route}/files`, {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
    },
    body: file,
  });
}

/** Quick feedback in the browser; the server checks the real file content. */
export function chatFileProblem(file: File): string | null {
  if (!(CHAT_FILE_TYPES as readonly string[]).includes(file.type)) {
    return `${file.name}: only images and PDF files can be sent.`;
  }
  if (file.size > CHAT_FILE_MAX_SIZE) return `${file.name}: the file is larger than 10 MB.`;
  return null;
}

/** Same order as the server. */
function inOrder(messages: ChatMessage[]): ChatMessage[] {
  return messages.sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  );
}

/** Adds the newest page to what is on screen. */
export function withNewestPage(shown: ChatPage | null, page: ChatPage): ChatPage {
  if (!shown || shown.messages.length === 0) return page;
  // The portal's address is the same for every client: another login in this browser is another chat.
  if (shown.chatId && shown.chatId !== page.chatId) return page;
  const pageIds = new Set(page.messages.map((message) => message.id));
  const overlaps = shown.messages.some((message) => pageIds.has(message.id));
  // More than one page arrived since the last look: start over instead of hiding a gap.
  if (!overlaps && page.hasMore) return page;
  return {
    chatId: page.chatId,
    messages: inOrder([
      ...shown.messages.filter((message) => !pageIds.has(message.id)),
      ...page.messages,
    ]),
    hasMore: shown.hasMore,
  };
}

/** Puts an older page in front of what is on screen. */
export function withOlderPage(shown: ChatPage, page: ChatPage): ChatPage {
  const known = new Set(shown.messages.map((message) => message.id));
  return {
    ...shown,
    messages: [...page.messages.filter((message) => !known.has(message.id)), ...shown.messages],
    hasMore: page.hasMore,
  };
}

/** Shows an own message at once, before the next look at the server. */
export function withSentMessage(shown: ChatPage | null, message: ChatMessage): ChatPage {
  if (!shown) return { messages: [message], hasMore: false };
  if (shown.messages.some((entry) => entry.id === message.id)) return shown;
  return { ...shown, messages: [...shown.messages, message] };
}
