import { DEFAULT_MEDIA_FORMAT, MEDIA_FORMATS } from '../config/media';
import type { PortalPostMedia } from '../types/portal-content';
import { isSafeFileUrl } from './safe-url';

/** Reads `SocialPost.media` as stored (JSON) and leaves out anything that is not a file address. */
export function readPostMedia(value: unknown): PortalPostMedia[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(
    (entry: { url?: unknown; type?: unknown; format?: unknown; alt?: unknown } | null) =>
      isSafeFileUrl(entry?.url)
        ? [
            {
              url: entry.url,
              type: entry.type === 'video' ? ('video' as const) : ('image' as const),
              format:
                MEDIA_FORMATS.find((format) => format === entry.format) ?? DEFAULT_MEDIA_FORMAT,
              alt: typeof entry.alt === 'string' ? entry.alt : null,
            },
          ]
        : []
  );
}
