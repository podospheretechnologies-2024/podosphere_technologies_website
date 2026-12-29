export interface PortalMediaTileItem {
  name: string;
  url: string;
  type: 'image' | 'video';
  thumbnailUrl: string | null;
}

/** One file of the client's library. It opens in a new tab. */
export function PortalMediaTile({ item }: { item: PortalMediaTileItem }) {
  const isVideo = item.type === 'video';
  const picture = isVideo ? item.thumbnailUrl : item.url;
  const box = 'bg-surface-muted aspect-square w-full object-cover';
  return (
    <a
      href={item.url}
      target="_blank"
      rel="noreferrer"
      className="border-border bg-surface overflow-hidden rounded-xl border shadow-sm"
    >
      {picture ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={picture} alt={item.name} className={box} />
      ) : (
        <video
          // Without a moment to jump to, phones show an empty box instead of a frame.
          src={`${item.url}#t=0.1`}
          aria-label={item.name}
          muted
          playsInline
          preload="metadata"
          className={box}
        />
      )}
      <div className="flex items-center justify-between gap-1 px-2 py-1.5">
        <p className="text-muted-foreground truncate text-xs">{item.name}</p>
        {isVideo ? (
          <span className="text-muted-foreground shrink-0 text-[10px] font-medium tracking-wide uppercase">
            Video
          </span>
        ) : null}
      </div>
    </a>
  );
}
