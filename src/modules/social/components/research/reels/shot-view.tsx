'use client';

import { Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { shotAt, timeLabel } from '../../../lib/research-reels';
import { drawFrames } from '../../../lib/research-reels-frames';
import type { ReelShot } from '../../../types/research';

/** Pictures by the place of their shot; empty until they are drawn, and where they cannot be. */
function useFrames(videoUrl: string | null, shots: readonly ReelShot[]): (string | undefined)[] {
  // A cut is often a blend, so the picture is taken a little into the shot.
  const times = shots.map(({ from, to }) => from + (to - from) * 0.4).join(',');
  const key = videoUrl && `${videoUrl} ${times}`;
  const [frames, setFrames] = useState<{ key: string; pictures: (string | undefined)[] }>();

  useEffect(() => {
    if (!key || !videoUrl) return;
    const controller = new AbortController();
    const made: string[] = [];
    void drawFrames(
      videoUrl,
      times.split(',').map(Number),
      (index, picture) => {
        made.push(picture);
        setFrames((before) => {
          const pictures = before?.key === key ? [...before.pictures] : [];
          pictures[index] = picture;
          return { key, pictures };
        });
      },
      controller.signal
    ).catch((error) => {
      // The words are there without them.
      if (!controller.signal.aborted) console.warn('[reels] no pictures of the shots', error);
    });
    return () => {
      controller.abort();
      made.forEach((picture) => URL.revokeObjectURL(picture));
    };
  }, [key, videoUrl, times]);

  return frames && frames.key === key ? frames.pictures : [];
}

/** The video with its shots. A tap on a shot makes the video jump there. */
export function ShotView({
  videoUrl,
  shots,
}: {
  /** Null when the private copy was deleted: only the words are left. */
  videoUrl: string | null;
  shots: readonly ReelShot[];
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const frames = useFrames(videoUrl, shots);

  function jump(index: number) {
    const player = video.current;
    if (!player) return;
    player.currentTime = shots[index].from;
    setCurrent(index);
    const { top, bottom } = player.getBoundingClientRect();
    if (top >= 0 && bottom <= window.innerHeight) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    player.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  }

  return (
    <div
      className={cn(
        'grid min-w-0 gap-4',
        videoUrl && 'lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:items-start'
      )}
    >
      {videoUrl && (
        <div className="min-w-0 space-y-3 lg:sticky lg:top-4">
          <ReelPlayer
            ref={video}
            url={videoUrl}
            onTime={(time) => setCurrent(shotAt(shots, time))}
          />
        </div>
      )}
      <div className="min-w-0 space-y-3">
        {videoUrl && (
          <ol aria-label="Pictures of the shots" className="flex gap-2 overflow-x-auto p-1">
            {shots.map((shot, index) => (
              <li key={index} className="shrink-0">
                <button
                  type="button"
                  onClick={() => jump(index)}
                  aria-label={`Go to shot ${index + 1}, at ${timeLabel(shot.from, true)}`}
                  className={cn(
                    'border-border focus-visible:outline-primary block w-[4.5rem] overflow-hidden rounded-lg border text-xs focus-visible:outline-2',
                    current === index && 'ring-primary ring-2'
                  )}
                >
                  <span className="bg-surface-muted text-muted-foreground flex h-28 items-center justify-center">
                    {frames[index] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={frames[index]} alt="" className="size-full object-cover" />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span className="block py-1 tabular-nums">{timeLabel(shot.from, true)}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <ol className="space-y-2">
          {shots.map((shot, index) => (
            <Shot
              key={index}
              shot={shot}
              number={index + 1}
              isCurrent={current === index}
              onJump={videoUrl ? () => jump(index) : null}
            />
          ))}
        </ol>
      </div>
    </div>
  );
}

export function ReelPlayer({
  ref,
  url,
  onTime,
}: {
  ref?: React.Ref<HTMLVideoElement>;
  url: string;
  onTime?: (time: number) => void;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <video
        ref={ref}
        src={url}
        controls
        playsInline
        preload="metadata"
        aria-label="The reel"
        onError={() => setFailed(true)}
        onLoadedMetadata={() => setFailed(false)}
        onTimeUpdate={(event) => onTime?.(event.currentTarget.currentTime)}
        className="max-h-[60vh] w-full rounded-lg bg-black"
      />
      {failed && (
        <p role="status" className="text-muted-foreground text-xs">
          The video cannot be played here. Load the page again, or try another browser.
        </p>
      )}
    </>
  );
}

function Shot({
  shot,
  number,
  isCurrent,
  onJump,
}: {
  shot: ReelShot;
  number: number;
  isCurrent: boolean;
  onJump: (() => void) | null;
}) {
  const time = `${timeLabel(shot.from, true)} to ${timeLabel(shot.to, true)}`;
  const heading = 'text-sm font-medium tabular-nums';
  const more: [string, string][] = [
    ['Camera', shot.camera],
    ['Sound', shot.sound],
    ['What it does (guess)', shot.purpose],
  ];
  return (
    <li
      aria-current={isCurrent || undefined}
      className={cn(
        'border-border min-w-0 space-y-1 rounded-lg border p-3 text-sm break-words',
        isCurrent && 'border-primary bg-primary/5'
      )}
    >
      {onJump ? (
        <button
          type="button"
          onClick={onJump}
          className={cn(
            heading,
            'text-primary focus-visible:outline-primary -my-2 -ml-1 flex min-h-10 items-center gap-1.5 rounded px-1 hover:underline focus-visible:outline-2'
          )}
        >
          <Play aria-hidden className="size-3.5" />
          Shot {number}, {time}
        </button>
      ) : (
        <h4 className={heading}>
          Shot {number}, {time}
        </h4>
      )}
      {shot.seen && <p>{shot.seen}</p>}
      {shot.screenText && (
        <p>
          <span className="text-muted-foreground">On screen: </span>“{shot.screenText}”
        </p>
      )}
      {shot.spoken && (
        <p>
          <span className="text-muted-foreground">Spoken: </span>“{shot.spoken}”
        </p>
      )}
      <p className="text-muted-foreground text-xs">
        {more
          .filter(([, text]) => text)
          .map(([label, text]) => `${label}: ${text}`)
          .join(' · ')}
      </p>
    </li>
  );
}
