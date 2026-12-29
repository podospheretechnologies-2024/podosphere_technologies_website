'use client';

import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { PostMedia } from '../../../types/post';
import { MediaThumb } from './media-thumb';

interface MediaStripProps {
  media: PostMedia[];
  onChange: (media: PostMedia[]) => void;
  onVideoLength?: (mediaId: string, seconds: number) => void;
}

const moveButton =
  'text-muted-foreground hover:bg-surface-muted hover:text-foreground flex h-8 flex-1 items-center justify-center rounded-md transition disabled:opacity-30';

/** The files of one post. Several are the slides of a carousel, in the order they are shown. */
export function MediaStrip({ media, onChange, onVideoLength }: MediaStripProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const [announcement, setAnnouncement] = useState('');
  const isCarousel = media.length > 1;

  function move(from: number, to: number) {
    const next = [...media];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
    setAnnouncement(`Slide ${from + 1} is now slide ${to + 1} of ${media.length}`);
    // The slide takes the focus along, so it can be moved again. At either end only one of its
    // buttons still works.
    requestAnimationFrame(() => {
      const buttons =
        listRef.current?.children[to]?.querySelectorAll<HTMLButtonElement>('button[data-move]');
      if (!buttons) return;
      const [earlier, later] = buttons;
      const wanted = to < from ? earlier : later;
      (wanted.disabled ? (to < from ? later : earlier) : wanted).focus();
    });
  }

  return (
    <>
      <ul ref={listRef} className="flex flex-wrap gap-2">
        {media.map((item, index) => {
          const name = isCarousel
            ? `slide ${index + 1}`
            : item.type === 'video'
              ? 'video'
              : 'picture';
          return (
            <li key={item.id} className="w-20">
              <div className="bg-surface-muted relative size-20 overflow-hidden rounded-md">
                <MediaThumb
                  media={item}
                  sizes="80px"
                  onVideoLength={(seconds) => onVideoLength?.(item.id, seconds)}
                />
                {isCarousel && (
                  <span className="absolute top-1 left-1 flex size-5 items-center justify-center rounded-full bg-black/70 text-[11px] font-semibold text-white tabular-nums">
                    {index + 1}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onChange(media.filter((entry) => entry.id !== item.id))}
                  aria-label={`Remove ${name}`}
                  className="absolute top-0.5 right-0.5 flex size-7 items-center justify-center rounded-full bg-black/70 text-white"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              {isCarousel && (
                <div className="mt-1 flex">
                  <button
                    type="button"
                    data-move
                    onClick={() => move(index, index - 1)}
                    disabled={index === 0}
                    aria-label={`Move ${name} earlier`}
                    className={moveButton}
                  >
                    <ChevronLeft className="size-4" />
                  </button>
                  <button
                    type="button"
                    data-move
                    onClick={() => move(index, index + 1)}
                    disabled={index === media.length - 1}
                    aria-label={`Move ${name} later`}
                    className={moveButton}
                  >
                    <ChevronRight className="size-4" />
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );
}
