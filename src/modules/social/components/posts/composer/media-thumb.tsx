'use client';

import Image from 'next/image';
import { useState } from 'react';
import type { MediaKind } from '../../../types/media';

/** 75 → "1:15". A tail of less than a second does not count. */
export function videoLength(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

interface MediaThumbProps {
  media: { url: string; type: MediaKind };
  sizes: string;
  /** Called once the browser knows how long the video is. */
  onVideoLength?: (seconds: number) => void;
}

/** A picture, or the first moments of a video with its length. Fills a `relative` box. */
export function MediaThumb({ media, sizes, onVideoLength }: MediaThumbProps) {
  const [seconds, setSeconds] = useState<number | null>(null);

  if (media.type !== 'video') {
    return <Image src={media.url} alt="" fill unoptimized sizes={sizes} className="object-cover" />;
  }
  return (
    <>
      <video
        // Without a moment to jump to, phones show an empty box instead of a frame.
        src={`${media.url}#t=0.1`}
        className="h-full w-full object-cover"
        muted
        playsInline
        preload="metadata"
        onLoadedMetadata={(event) => {
          const { duration } = event.currentTarget;
          if (!Number.isFinite(duration)) return;
          setSeconds(duration);
          onVideoLength?.(duration);
        }}
      />
      {seconds !== null && (
        <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[10px] font-medium text-white tabular-nums">
          {videoLength(seconds)}
        </span>
      )}
    </>
  );
}
