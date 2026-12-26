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

/**
 * What the inbox saves for a direct message. One without text gets a line per attachment, such as
 * "[Image] https://...". The preview leaves the long links out. Null when there is nothing to show.
 */
export function dmText(message: DmMessage | undefined): { body: string; preview: string } | null {
  if (!message || message.is_deleted) return null;
  const text = message.text?.trim();
  if (text) return { body: text, preview: text };

  const parts = (message.attachments ?? []).map(({ type, payload }) => {
    const known = payload?.sticker_id ? 'Sticker' : ATTACHMENT_LABELS[type ?? ''];
    const url = payload?.url?.startsWith('https://') ? payload.url : null;
    return { label: `[${known ?? 'Attachment'}]`, url };
  });
  if (parts.length === 0) {
    if (!message.is_unsupported) return null;
    parts.push({ label: '[Message that can only be seen in the app]', url: null });
  }
  return {
    body: parts.map(({ label, url }) => (url ? `${label} ${url}` : label)).join('\n'),
    preview: parts.map(({ label }) => label).join(' '),
  };
}
