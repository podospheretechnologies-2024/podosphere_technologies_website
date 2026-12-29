import type { MediaMimeType } from './media';

/** Messages per page, in the portal and in the agency app. */
export const CHAT_PAGE_SIZE = 50;
export const CHAT_TEXT_MAX_LENGTH = 4000;
export const CHAT_MAX_FILES = 10;
export const CHAT_FILE_MAX_SIZE = 10 * 1024 * 1024;

/** How often an open chat looks for new messages. SWR skips this while the page is hidden. */
export const CHAT_POLL_MS = 10_000;
export const CHAT_UNREAD_POLL_MS = 30_000;

/** One alert per client (or per portal login) in this time, however many messages are written. */
export const CHAT_ALERT_MINUTES = 15;

/** Images every browser can show, plus PDF. The server checks the real file content. */
export const CHAT_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
] as const satisfies readonly MediaMimeType[];
export const CHAT_FILE_TYPES = [...CHAT_IMAGE_TYPES, 'application/pdf'] as const;

export type ChatFileType = (typeof CHAT_FILE_TYPES)[number];
