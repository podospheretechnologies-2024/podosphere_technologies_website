import { DEFAULT_MEDIA_FORMAT, MEDIA_FORMATS, type MediaFormat } from '../config/media';
import type { MediaItem } from '../types/media';
import type { PortalPostMedia } from '../types/portal-content';
import type { PostMedia } from '../types/post';
import { isSafeFileUrl } from './safe-url';

/** A format as stored or sent, or undefined when there is none. */
export function readMediaFormat(value: unknown): MediaFormat | undefined {
  return MEDIA_FORMATS.find((format) => format === value);
}

/** A library file as a post holds it, with what the checks before scheduling need. */
export function toPostMedia(media: MediaItem, format: MediaFormat): PostMedia {
  return {
    id: media.id,
    url: media.url,
    type: media.type,
    format,
    alt: media.alt,
    mimeType: media.mimeType,
    width: media.width,
    height: media.height,
    fileSize: media.fileSize,
  };
}

/**
 * The format each file of one post really goes out in. Several files are always one carousel in the
 * feed, whatever each file was uploaded as, and only a video can be a reel.
 */
export function withPostFormat<T extends { type?: string; format?: MediaFormat }>(
  media: readonly T[]
): (T & { format: MediaFormat })[] {
  return media.map((item) => {
    const format = media.length > 1 ? DEFAULT_MEDIA_FORMAT : (item.format ?? DEFAULT_MEDIA_FORMAT);
    return { ...item, format: format === 'reel' && item.type !== 'video' ? 'post' : format };
  });
}

/**
 * The files of one item as the API takes them: which ones, in what order, shown how, and what the
 * pictures are described as. A video has no such text, so nothing is said about it.
 */
export function mediaInput(media: readonly Pick<PostMedia, 'id' | 'type' | 'format' | 'alt'>[]) {
  return {
    mediaIds: media.map((item) => item.id),
    mediaFormats: Object.fromEntries(withPostFormat(media).map((item) => [item.id, item.format])),
    mediaAlts: Object.fromEntries(
      media.flatMap((item) => (item.type === 'image' ? [[item.id, item.alt?.trim() ?? '']] : []))
    ),
  };
}

/**
 * Reads `SocialPost.media` of one post as stored (JSON), in the format it really goes out in, and
 * leaves out anything that is not a file address.
 */
export function readPostMedia(value: unknown): PortalPostMedia[] {
  if (!Array.isArray(value)) return [];
  return withPostFormat(
    value.flatMap(
      (entry: { url?: unknown; type?: unknown; format?: unknown; alt?: unknown } | null) =>
        isSafeFileUrl(entry?.url)
          ? [
              {
                url: entry.url,
                type: entry.type === 'video' ? ('video' as const) : ('image' as const),
                format: readMediaFormat(entry.format),
                alt: typeof entry.alt === 'string' ? entry.alt : null,
              },
            ]
          : []
    )
  );
}
