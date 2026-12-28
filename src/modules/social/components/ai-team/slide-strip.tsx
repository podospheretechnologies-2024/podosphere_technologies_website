'use client';

import { useState, type Ref } from 'react';
import { cn } from '@/shared/lib/cn';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '../../config/ai-team';
import {
  findingCounts,
  findingsFor,
  isSlideChanged,
  type SlideDraft,
} from '../../lib/ai-team.client';
import type { MadePost, ReviewFinding } from '../../types/ai-team';

interface SlideStripProps {
  slides: readonly SlideDraft[];
  made: MadePost;
  selected: number;
  findings: readonly ReviewFinding[];
  imageUrl: (savedSlide: number) => string;
  listRef: Ref<HTMLUListElement>;
  onSelect: (index: number) => void;
}

/** The real pictures, in order. Swipe on a phone; a press opens the words of a slide below. */
export function SlideStrip({
  slides,
  made,
  selected,
  findings,
  imageUrl,
  listRef,
  onSelect,
}: SlideStripProps) {
  return (
    <ul
      ref={listRef}
      aria-label="Slides"
      className="flex snap-x snap-proximity gap-3 overflow-x-auto p-1 pb-3"
    >
      {slides.map((entry, index) => {
        const { must, look } = findingCounts(findingsFor(findings, entry.saved));
        const isSelected = index === selected;
        const changed = isSlideChanged(entry, made);
        return (
          <li key={entry.key} className="w-48 shrink-0 snap-center sm:w-56">
            <button
              type="button"
              aria-current={isSelected}
              aria-label={`Slide ${index + 1} of ${slides.length}: ${entry.slide.title || 'no title yet'}${changed ? ', not saved' : ''}`}
              onClick={() => onSelect(index)}
              className={cn(
                'bg-surface-muted relative block w-full overflow-hidden rounded-lg outline-2 outline-offset-2 transition',
                isSelected ? 'outline-primary' : 'focus-visible:outline-primary outline-transparent'
              )}
              style={{ aspectRatio: `${SLIDE_WIDTH} / ${SLIDE_HEIGHT}` }}
            >
              {entry.saved === null ? (
                <span className="text-muted-foreground absolute inset-0 flex items-center justify-center p-4 text-sm">
                  Save to see the picture
                </span>
              ) : (
                <SlidePicture
                  key={imageUrl(entry.saved)}
                  src={imageUrl(entry.saved)}
                  alt={made.altTexts[entry.saved - 1] || entry.slide.title}
                />
              )}
              <span className="absolute top-2 left-2 rounded-full bg-black/70 px-2 py-0.5 text-xs font-semibold text-white tabular-nums">
                {index + 1}
              </span>
              {changed && entry.saved !== null && (
                <span className="absolute inset-x-0 bottom-0 bg-black/70 px-2 py-1 text-xs text-white">
                  Changed. Save to see the new picture
                </span>
              )}
            </button>
            <p className={cn('mt-1.5 min-h-4 text-xs', must > 0 ? 'text-danger' : 'text-warning')}>
              {must > 0 && `${must} to fix`}
              {must > 0 && look > 0 && ', '}
              {look > 0 && `${look} to look at`}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

function SlidePicture({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className="text-muted-foreground absolute inset-0 flex items-center justify-center p-4 text-sm">
        The picture did not load. Close the post and open it again.
      </span>
    );
  }
  return (
    // Drawn by our own server for this version; nothing for the image optimizer to do.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      width={SLIDE_WIDTH}
      height={SLIDE_HEIGHT}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover"
    />
  );
}
