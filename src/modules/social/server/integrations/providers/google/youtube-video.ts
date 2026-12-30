import {
  YOUTUBE_DESCRIPTION_MAX_LENGTH,
  YOUTUBE_TITLE_MAX_LENGTH,
  type YouTubeOptions,
} from '../../../../config/channel-options';

/** YouTube refuses a title or description with < or > in it, so they become ‹ and ›. */
function withoutAngleBrackets(text: string): string {
  return text.replaceAll('<', '‹').replaceAll('>', '›');
}

function titleFromCaption(caption: string): string {
  // The cut can fall in the middle of an emoji; half of one is not valid text.
  const start = caption.slice(0, YOUTUBE_TITLE_MAX_LENGTH).replace(/[\uD800-\uDBFF]$/, '');
  return start.trim() ? start : 'Video';
}

/**
 * The body of `videos.insert`. The description is always the whole caption, also when its start is
 * used as the title. A field nobody filled in is not sent, so YouTube uses the channel's setting.
 * `written` is the caption before its links were swapped for tracked ones: titles come from there.
 */
export function youtubeVideo(content: string, options: YouTubeOptions = {}, written = content) {
  const caption = withoutAngleBrackets(content);
  const { title, tags, privacy, madeForKids, synthetic } = options;
  return {
    snippet: {
      title: title || titleFromCaption(withoutAngleBrackets(written)),
      description: caption,
      ...(tags?.length ? { tags } : {}),
    },
    status: {
      privacyStatus: privacy ?? 'public',
      ...(madeForKids === undefined ? {} : { selfDeclaredMadeForKids: madeForKids }),
      ...(synthetic ? { containsSyntheticMedia: true } : {}),
    },
  };
}

/** What the description takes at YouTube, which counts bytes. */
export function descriptionBytes(content: string): number {
  return Buffer.byteLength(withoutAngleBrackets(content));
}

/** Why the caption cannot be the description, instead of cutting it without a word. */
export function descriptionProblem(content: string): string | null {
  return content.length > YOUTUBE_DESCRIPTION_MAX_LENGTH
    ? `The YouTube description can be at most ${YOUTUBE_DESCRIPTION_MAX_LENGTH} characters (${content.length} used)`
    : null;
}

/** Part of the `video` resource that YouTube answers with once an upload is complete. */
export interface UploadedVideo {
  id?: string;
  status?: { privacyStatus?: string };
}

export type UploadState =
  | { kind: 'done'; video: UploadedVideo }
  /** YouTube has the first `received` bytes and no video yet. */
  | { kind: 'partial'; received: number }
  | { kind: 'unknown' };

/**
 * Asks YouTube what became of an upload whose answer got lost. It sends no video data and one upload
 * address can only ever make one video, so asking, and sending the rest to the same address, cannot
 * post twice. https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
 */
export async function readUploadState(uploadUrl: string, size: number): Promise<UploadState> {
  let response: Response;
  try {
    response = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Range': `bytes */${size}` },
      redirect: 'manual',
    });
  } catch {
    return { kind: 'unknown' };
  }
  if (response.ok) {
    const video = (await response.json().catch(() => null)) as UploadedVideo | null;
    return video?.id ? { kind: 'done', video } : { kind: 'unknown' };
  }
  if (response.status !== 308) return { kind: 'unknown' };
  const range = response.headers.get('range');
  const last = range ? /^bytes=0-(\d+)$/.exec(range.trim())?.[1] : undefined;
  if (range && last === undefined) return { kind: 'unknown' };
  const received = last === undefined ? 0 : Number(last) + 1;
  // Everything arrived, YouTube is still making the video: there is nothing left to send.
  return received < size ? { kind: 'partial', received } : { kind: 'unknown' };
}
