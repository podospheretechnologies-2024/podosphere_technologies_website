import { INBOX_MEDIA_TYPES, type InboxMediaType } from '../config/inbox';
import type { InboxMediaItem } from '../types/inbox';

/**
 * Pictures, videos and files of a chat message, as the screens may show them. Used on the server for
 * the team's inbox and the client portal alike.
 */

/** Meta's own file servers. Only links to these are loaded in a browser. */
const META_MEDIA_HOSTS = ['fbcdn.net', 'cdninstagram.com', 'fbsbx.com'];

/** Our stored files (storage/local.storage.ts). */
const OWN_FILE = /^\/api\/social\/media\/files\/[A-Za-z0-9_-][A-Za-z0-9._/-]*$/;

export function isMetaMediaUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname, port, username, password } = new URL(value);
  return (
    protocol === 'https:' &&
    !port &&
    !username &&
    !password &&
    META_MEDIA_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`))
  );
}

export function isShownMediaUrl(value: string): boolean {
  return (OWN_FILE.test(value) && !value.includes('..')) || isMetaMediaUrl(value);
}

export const MEDIA_LABELS: Record<InboxMediaType, string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  file: 'File',
};

/** "[Image] https://...", "[File] price-list.pdf" or just "[Video]", as `body` holds them. */
const MEDIA_LINE = /^\[(Image|Video|Audio|File|Sticker)\](?: (.+))?$/;

const LABEL_TYPES: Record<string, InboxMediaType> = {
  Image: 'image',
  Sticker: 'image',
  Video: 'video',
  Audio: 'audio',
  File: 'file',
};

/** The line that stands for a file in `body`, for search, the chat list and AI. */
export function mediaLine({ type, name }: Pick<InboxMediaItem, 'type' | 'name'>): string {
  return type === 'file' && name ? `[File] ${name}` : `[${MEDIA_LABELS[type]}]`;
}

/** The JSON column, with everything dropped that a screen must not load. */
function storedMedia(value: unknown): InboxMediaItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const { type, url, name } = (entry ?? {}) as Record<string, unknown>;
    const known = INBOX_MEDIA_TYPES.find((item) => item === type);
    if (!known || typeof url !== 'string' || !isShownMediaUrl(url)) return [];
    return [{ type: known, url, name: typeof name === 'string' && name ? name : null }];
  });
}

/**
 * Splits a stored message into its text and its media. Rows from before the media column only have
 * "[Image] https://..." lines; those become pictures too. A link to any other host stays text.
 */
export function readInboxMessage(
  body: string,
  media: unknown
): { body: string; media: InboxMediaItem[] } {
  const stored = storedMedia(media);
  const old: InboxMediaItem[] = [];
  const text = body.split('\n').filter((line) => {
    const [, label, rest] = MEDIA_LINE.exec(line) ?? [];
    if (!label) return true;
    const link = rest?.startsWith('https://') ? rest : null;
    if (link && !isMetaMediaUrl(link)) return true;
    if (stored.length > 0) return false;
    if (!link) return true;
    old.push({ type: LABEL_TYPES[label], url: link, name: null });
    return false;
  });
  return { body: text.join('\n').trim(), media: stored.length > 0 ? stored : old };
}
