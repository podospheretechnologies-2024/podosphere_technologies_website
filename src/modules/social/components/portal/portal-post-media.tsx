import { isSafeFileUrl } from '../../lib/safe-url';

type Item = { url: string; type: 'image' | 'video'; alt: string | null };

/** Reads `SocialPost.media` as stored (JSON) and leaves out anything that is not a file address. */
export function readPostMedia(value: unknown): Item[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: { url?: unknown; type?: unknown; alt?: unknown } | null) =>
    isSafeFileUrl(entry?.url)
      ? [
          {
            url: entry.url,
            type: entry.type === 'video' ? ('video' as const) : ('image' as const),
            alt: typeof entry.alt === 'string' ? entry.alt : null,
          },
        ]
      : []
  );
}

/** The images and videos of a post, so the client approves what will really be published. */
export function PortalPostMedia({ media }: { media: unknown }) {
  const items = readPostMedia(media);
  if (items.length === 0) return null;
  return (
    <div className={items.length > 1 ? 'mb-4 grid grid-cols-2 gap-2' : 'mb-4'}>
      {items.map((item, index) =>
        item.type === 'video' ? (
          <video
            key={`${item.url}-${index}`}
            src={item.url}
            controls
            playsInline
            preload="metadata"
            aria-label={item.alt ?? 'Post video'}
            className="max-h-96 w-full rounded-lg bg-surface-muted object-contain"
          />
        ) : (
          <a
            key={`${item.url}-${index}`}
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open image ${index + 1}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- uploaded file */}
            <img
              src={item.url}
              alt={item.alt ?? 'Post image'}
              loading="lazy"
              className="max-h-96 w-full rounded-lg bg-surface-muted object-contain"
            />
          </a>
        )
      )}
    </div>
  );
}
