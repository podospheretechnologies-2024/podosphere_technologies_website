import type { InboxMediaType } from '../../config/inbox';
import type { InboxMediaItem } from '../../types/inbox';

/** `message` of a Messenger or Instagram messaging webhook, as far as the inbox reads it. */
export interface DmMessage {
  mid?: string;
  text?: string;
  is_echo?: boolean;
  /** The person took the message back. */
  is_deleted?: boolean;
  /** Something Meta does not pass on, such as a disappearing photo. */
  is_unsupported?: boolean;
  attachments?: { type?: string; payload?: { url?: string; sticker_id?: number | string } }[];
}

/** Stands in place of a message that the person took back. */
export const UNSENT_TEXT = '[Message unsent by the person]';
const APP_ONLY_TEXT = '[Message that can only be seen in the app]';

const ATTACHMENT_LABELS: Record<string, string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  file: 'File',
  sticker: 'Sticker',
  media: 'Media',
  share: 'Shared post',
  post: 'Shared post',
  ig_post: 'Shared post',
  reel: 'Shared reel',
  ig_reel: 'Shared reel',
  story: 'Shared story',
  ig_story: 'Shared story',
  story_mention: 'Story mention',
  fallback: 'Link',
};

/** Attachments that are a picture, a video or a file themselves, not a link to a post or story. */
const MEDIA_TYPES: Record<string, InboxMediaType> = {
  image: 'image',
  sticker: 'image',
  video: 'video',
  audio: 'audio',
  file: 'file',
};

function mediaOf(message: DmMessage): InboxMediaItem[] {
  return (message.attachments ?? []).flatMap(({ type, payload }) => {
    const known = MEDIA_TYPES[type ?? ''];
    const url = payload?.url;
    return known && url?.startsWith('https://') ? [{ type: known, url, name: null }] : [];
  });
}

export interface DmContent {
  body: string;
  preview: string;
  media: InboxMediaItem[];
}

/**
 * What the inbox saves for a direct message. One without text gets a line per attachment, such as
 * "[Image] https://...". The preview leaves the long links out. Null when there is nothing to show.
 */
export function dmText(message: DmMessage | undefined): DmContent | null {
  if (!message || message.is_deleted) return null;
  const text = message.text?.trim();
  const media = mediaOf(message);
  if (text) return { body: text, preview: text, media };

  const parts = (message.attachments ?? []).map(({ type, payload }) => {
    const known = payload?.sticker_id ? 'Sticker' : ATTACHMENT_LABELS[type ?? ''];
    const url = payload?.url?.startsWith('https://') ? payload.url : null;
    return { label: `[${known ?? 'Attachment'}]`, url };
  });
  if (parts.length === 0) {
    if (!message.is_unsupported) return null;
    parts.push({ label: APP_ONLY_TEXT, url: null });
  }
  return {
    body: parts.map(({ label, url }) => (url ? `${label} ${url}` : label)).join('\n'),
    preview: parts.map(({ label }) => label).join(' '),
    media,
  };
}

const OUR_LINE = new RegExp(
  `^\\[(?:${['Attachment', ...new Set(Object.values(ATTACHMENT_LABELS))].join('|')})\\](?: https://\\S+)?$`
);

/** True when the inbox wrote this text itself: the person did not write any words. */
export function isOurText(body: string): boolean {
  return body
    .trim()
    .split('\n')
    .every(
      (line) =>
        line === UNSENT_TEXT ||
        line === APP_ONLY_TEXT ||
        OUR_LINE.test(line) ||
        // A button that was pressed, with the business's own words on it.
        /^\[Button\](?: |$)/.test(line)
    );
}
