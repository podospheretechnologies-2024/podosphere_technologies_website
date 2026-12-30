'use client';

import dayjs from 'dayjs';
import {
  Bookmark,
  Camera,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Heart,
  MapPin,
  MessageCircle,
  Music,
  Send,
  UserRound,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import Image from 'next/image';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { cn } from '@/shared/lib/cn';
import { instagramNames, type InstagramOptions } from '../../config/channel-options';
import { STORY_IMAGE_DURATION_MS } from '../../config/media';
import type { MediaItem } from '../../types/media';

interface FrameProps {
  media: MediaItem;
  accountName: string;
  /** Plays videos (and the story progress bar) while true. */
  active: boolean;
  /** Shows the sound toggle; off in the grid where the whole card is one button. */
  controls?: boolean;
  /** Caption shown under the media; defaults to the file name. */
  caption?: string;
  /** Extra slides for Instagram carousel posts (composer preview). */
  gallery?: MediaItem[];
  picture?: string | null;
  /** Collaborators, tags, location and trial of the post. */
  options?: InstagramOptions;
  /** Only what is really in the post: no example counts, dates or handles, and the full caption. */
  plain?: boolean;
}

const ICON_STROKE = 1.75;

function toHandle(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9._]/g, '') || 'podosphere';
}

function toCaption(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '');
}

// Instagram's short story timestamps: "now", "12m", "3h", "2d", "5w".
function shortAge(iso: string): string {
  const minutes = dayjs().diff(dayjs(iso), 'minute');
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 60 * 24 * 7) return `${Math.floor(minutes / (60 * 24))}d`;
  return `${Math.floor(minutes / (60 * 24 * 7))}w`;
}

/** The account and who shares the post with it, in Instagram's own words. */
function AccountNames({ handle, collaborators }: { handle: string; collaborators?: string[] }) {
  const others = collaborators ?? [];
  return (
    <span
      className="block truncate text-[13px] font-semibold"
      title={others.length > 0 ? instagramNames([handle, ...others]) : undefined}
    >
      {handle}
      {others.length > 0 && (
        <>
          <span className="font-normal"> and </span>
          {others.length === 1 ? others[0] : `${others.length} others`}
        </>
      )}
    </span>
  );
}

/** How many people are tagged on the file that is on screen. */
function TagCount({
  options,
  mediaId,
  className,
}: {
  options: InstagramOptions | undefined;
  mediaId: string;
  className: string;
}) {
  const count = options?.userTags?.filter((tag) => tag.mediaId === mediaId).length ?? 0;
  if (count === 0) return null;
  return (
    <span
      role="img"
      aria-label={`${count} ${count === 1 ? 'person' : 'people'} tagged`}
      className={cn(
        'flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-[11px] font-semibold text-white tabular-nums',
        className
      )}
    >
      <UserRound className="size-3 fill-current" />
      {count}
    </span>
  );
}

function useActiveVideo(active: boolean) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (active) {
      void video.play().catch(() => undefined);
    } else {
      video.pause();
      video.currentTime = 0;
    }
  }, [active]);

  return videoRef;
}

function Avatar({
  name,
  picture,
  ring = false,
  size = 28,
}: {
  name: string;
  picture?: string | null;
  ring?: boolean;
  size?: number;
}) {
  const face = picture ? (
    // eslint-disable-next-line @next/next/no-img-element -- channel picture
    <img
      src={picture}
      alt=""
      className="shrink-0 rounded-full object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    <span
      className="flex items-center justify-center rounded-full bg-neutral-800 text-[11px] font-semibold text-white"
      style={{ width: size, height: size }}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );

  if (!ring) {
    return face;
  }
  return (
    <span className="shrink-0 rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 p-[2px]">
      <span className="block rounded-full bg-white p-[2px]">{face}</span>
    </span>
  );
}

function FrameMedia({
  media,
  muted,
  videoRef,
  fit = 'cover',
}: {
  media: MediaItem;
  muted: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  fit?: 'cover' | 'contain';
}) {
  if (media.type === 'video') {
    return (
      <video
        ref={videoRef}
        src={media.url}
        muted={muted}
        loop
        playsInline
        preload="metadata"
        className="absolute inset-0 h-full w-full object-cover"
      />
    );
  }

  return (
    <Image
      src={media.url}
      alt={media.alt ?? media.name}
      fill
      unoptimized
      sizes="(min-width: 1280px) 20vw, (min-width: 640px) 33vw, 50vw"
      className={fit === 'cover' ? 'object-cover' : 'object-contain'}
    />
  );
}

function SoundToggle({
  muted,
  onToggle,
  className,
}: {
  muted: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const Icon = muted ? VolumeX : Volume2;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
      className={cn('rounded-full bg-black/60 p-1.5 text-white', className)}
    >
      <Icon className="size-3.5" />
    </button>
  );
}

/** One slide of a carousel. Only the one on screen plays. */
function CarouselSlide({
  media,
  playing,
  muted,
  label,
}: {
  media: MediaItem;
  playing: boolean;
  muted: boolean;
  label: string;
}) {
  const videoRef = useActiveVideo(playing);
  return (
    <div
      role="group"
      aria-roledescription="slide"
      aria-label={label}
      className="relative h-full w-full shrink-0 snap-center snap-always"
    >
      <FrameMedia media={media} muted={muted} videoRef={videoRef} />
    </div>
  );
}

export function InstagramPostFrame({
  media,
  accountName,
  active,
  controls,
  caption,
  gallery,
  picture,
  options,
  plain,
}: FrameProps) {
  const slides = gallery && gallery.length > 0 ? gallery : [media];
  const slideKey = slides.map((slide) => slide.id).join('|');
  const [index, setIndex] = useState(0);
  const current = slides[Math.min(index, slides.length - 1)] ?? media;
  const stripRef = useRef<HTMLDivElement>(null);
  const videoRef = useActiveVideo(active && current.type === 'video');
  const [muted, setMuted] = useState(true);
  const handle = plain ? accountName : toHandle(accountName);
  const body = caption?.trim() || (plain ? '' : toCaption(current.name));
  const isCarousel = slides.length > 1;

  useEffect(() => {
    setIndex(0);
    stripRef.current?.scrollTo({ left: 0, behavior: 'instant' });
  }, [slideKey]);

  /** Arrows and dots move the same strip a finger does; the number follows the strip. */
  function show(next: number) {
    const strip = stripRef.current;
    if (!strip || next < 0 || next >= slides.length) return;
    strip.scrollTo({ left: next * strip.clientWidth });
  }

  function followStrip() {
    const strip = stripRef.current;
    if (!strip || strip.clientWidth === 0) return;
    const next = Math.round(strip.scrollLeft / strip.clientWidth);
    setIndex(Math.min(Math.max(next, 0), slides.length - 1));
  }

  return (
    <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white text-neutral-900">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <Avatar name={handle} picture={picture} ring />
        <span className="min-w-0 leading-tight">
          <AccountNames handle={handle} collaborators={options?.collaborators} />
          {options?.locationId && (
            <span className="block truncate text-[11px]">
              {options.locationName ?? 'Location of the Page'}
            </span>
          )}
        </span>
        <Ellipsis className="ml-auto size-5 shrink-0" strokeWidth={ICON_STROKE} />
      </div>

      <div className="relative aspect-[4/5] bg-neutral-100">
        {isCarousel ? (
          <div
            ref={stripRef}
            onScroll={followStrip}
            className="flex h-full snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overflow-y-hidden overscroll-x-contain motion-safe:scroll-smooth [&::-webkit-scrollbar]:hidden"
          >
            {slides.map((slide, slideIndex) => (
              <CarouselSlide
                key={slide.id}
                media={slide}
                playing={active && slideIndex === index}
                muted={muted}
                label={`${slideIndex + 1} of ${slides.length}`}
              />
            ))}
          </div>
        ) : (
          <FrameMedia media={current} muted={muted} videoRef={videoRef} />
        )}
        {current.type === 'video' && controls && (
          <SoundToggle
            muted={muted}
            onToggle={() => setMuted(!muted)}
            className="absolute right-3 bottom-3 z-10"
          />
        )}
        <TagCount
          options={options}
          mediaId={current.id}
          className="absolute bottom-3 left-3 z-10"
        />
        {isCarousel && (
          <>
            {index > 0 && (
              <button
                type="button"
                aria-label="Previous slide"
                onClick={() => show(index - 1)}
                className="absolute top-1/2 left-2 z-10 flex size-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white transition hover:bg-black/70"
              >
                <ChevronLeft className="size-4" />
              </button>
            )}
            {index < slides.length - 1 && (
              <button
                type="button"
                aria-label="Next slide"
                onClick={() => show(index + 1)}
                className="absolute top-1/2 right-2 z-10 flex size-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white transition hover:bg-black/70"
              >
                <ChevronRight className="size-4" />
              </button>
            )}
            <div className="absolute top-3 right-3 z-10 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
              {index + 1}/{slides.length}
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex justify-center *:pointer-events-auto">
              {slides.map((slide, slideIndex) => (
                <button
                  key={slide.id}
                  type="button"
                  aria-label={`Go to slide ${slideIndex + 1}`}
                  onClick={() => show(slideIndex)}
                  aria-current={slideIndex === index || undefined}
                  className="p-1"
                >
                  <span
                    className={cn(
                      'block size-1.5 rounded-full transition',
                      slideIndex === index ? 'bg-white' : 'bg-white/45'
                    )}
                  />
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-3.5 px-3 pt-2.5">
        <Heart className="size-6" strokeWidth={ICON_STROKE} />
        <MessageCircle className="size-6 -scale-x-100" strokeWidth={ICON_STROKE} />
        <Send className="size-6" strokeWidth={ICON_STROKE} />
        <Bookmark className="ml-auto size-6" strokeWidth={ICON_STROKE} />
      </div>

      <div className="space-y-1 px-3 pt-2 pb-3 text-[13px]">
        {!plain && <p className="font-semibold">Be the first to like this</p>}
        <p className={plain ? 'break-words whitespace-pre-wrap' : 'line-clamp-2'}>
          <span className="font-semibold">{handle}</span> {body}
        </p>
        {!plain && (
          <p className="text-[11px] tracking-wide text-neutral-500 uppercase">
            {dayjs(current.createdAt).format('D MMMM')}
          </p>
        )}
      </div>
    </div>
  );
}

export function InstagramReelFrame({
  media,
  accountName,
  active,
  controls,
  caption,
  picture,
  options,
  plain,
}: FrameProps) {
  const videoRef = useActiveVideo(active);
  const [muted, setMuted] = useState(true);
  const handle = plain ? accountName : toHandle(accountName);
  const body = caption?.trim() || (plain ? '' : toCaption(media.name));

  return (
    <div className="relative aspect-[9/16] overflow-hidden rounded-xl bg-black text-white">
      <FrameMedia media={media} muted={muted} videoRef={videoRef} />
      <div className="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/50 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-black/70 to-transparent" />

      <div className="absolute inset-x-0 top-0 flex items-center justify-between p-3">
        <span className="flex items-center gap-2 text-lg font-bold">
          Reels
          {options?.trial && (
            <span className="rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-black">
              Trial reel
            </span>
          )}
        </span>
        <Camera className="size-6" strokeWidth={ICON_STROKE} />
      </div>
      {controls && (
        <SoundToggle
          muted={muted}
          onToggle={() => setMuted(!muted)}
          className="absolute top-14 right-3"
        />
      )}

      <div className="absolute right-2 bottom-4 flex flex-col items-center gap-4 text-[11px] font-medium">
        <span className="flex flex-col items-center gap-1">
          <Heart className="size-6" strokeWidth={ICON_STROKE} />
          {!plain && 'Like'}
        </span>
        <span className="flex flex-col items-center gap-1">
          <MessageCircle className="size-6 -scale-x-100" strokeWidth={ICON_STROKE} />
          {!plain && 0}
        </span>
        <Send className="size-6" strokeWidth={ICON_STROKE} />
        <Ellipsis className="size-6" strokeWidth={ICON_STROKE} />
        <span className="rounded-md border-2 border-white">
          <Avatar name={handle} picture={picture} size={22} />
        </span>
      </div>

      <div className="absolute right-14 bottom-4 left-3 space-y-2">
        <div className="flex items-center gap-2">
          <Avatar name={handle} picture={picture} />
          <AccountNames handle={handle} collaborators={options?.collaborators} />
          {!plain && (
            <span className="shrink-0 rounded-lg border border-white/70 px-2 py-0.5 text-xs font-semibold">
              Follow
            </span>
          )}
        </div>
        <p className="truncate text-[13px]">{body}</p>
        {options?.locationId && (
          <p className="flex items-center gap-1.5 text-xs">
            <MapPin className="size-3 shrink-0" />
            <span className="truncate">{options.locationName ?? 'Location of the Page'}</span>
          </p>
        )}
        <TagCount options={options} mediaId={media.id} className="w-fit" />
        {!plain && (
          <p className="flex items-center gap-1.5 text-xs">
            <Music className="size-3 shrink-0" />
            <span className="truncate">{handle} · Original audio</span>
          </p>
        )}
      </div>
    </div>
  );
}

export function InstagramStoryFrame({
  media,
  accountName,
  active,
  controls,
  picture,
  options,
  plain,
}: FrameProps) {
  const videoRef = useActiveVideo(active);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const handle = plain ? accountName : toHandle(accountName);

  useEffect(() => {
    if (!active) {
      return;
    }
    const startedAt = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const video = videoRef.current;
      setProgress(
        video
          ? video.duration
            ? video.currentTime / video.duration
            : 0
          : ((now - startedAt) % STORY_IMAGE_DURATION_MS) / STORY_IMAGE_DURATION_MS
      );
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, videoRef]);

  return (
    <div className="relative aspect-[9/16] overflow-hidden rounded-xl bg-neutral-900 text-white">
      {media.type === 'image' && (
        // Instagram fills the space around non-vertical photos with a blurred copy.
        <Image
          src={media.url}
          alt=""
          fill
          unoptimized
          sizes="20vw"
          className="scale-110 object-cover opacity-60 blur-2xl"
        />
      )}
      <FrameMedia media={media} muted={muted} videoRef={videoRef} fit="contain" />
      <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/50 to-transparent" />

      <div className="absolute inset-x-2 top-2 h-0.5 overflow-hidden rounded-full bg-white/35">
        <div
          className="h-full rounded-full bg-white"
          style={{ width: `${(active ? progress : 0) * 100}%` }}
        />
      </div>

      <div className="absolute inset-x-3 top-5 flex items-center gap-2">
        <Avatar name={handle} picture={picture} />
        <span className="truncate text-[13px] font-semibold">{handle}</span>
        {!plain && (
          <span className="shrink-0 text-[13px] text-white/70">{shortAge(media.createdAt)}</span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {media.type === 'video' && controls && (
            <SoundToggle muted={muted} onToggle={() => setMuted(!muted)} />
          )}
          <Ellipsis className="size-5" strokeWidth={ICON_STROKE} />
          <X className="size-6" strokeWidth={ICON_STROKE} />
        </div>
      </div>

      <TagCount options={options} mediaId={media.id} className="absolute bottom-16 left-3" />

      <div className="absolute inset-x-3 bottom-3 flex items-center gap-3">
        <span className="flex-1 truncate rounded-full border border-white/70 px-4 py-2 text-[13px] text-white/90">
          Send message
        </span>
        <Heart className="size-6 shrink-0" strokeWidth={ICON_STROKE} />
        <Send className="size-6 shrink-0" strokeWidth={ICON_STROKE} />
      </div>
    </div>
  );
}

export function InstagramFrame(props: FrameProps) {
  switch (props.media.format) {
    case 'reel':
      return <InstagramReelFrame {...props} />;
    case 'story':
      return <InstagramStoryFrame {...props} />;
    default:
      return <InstagramPostFrame {...props} />;
  }
}
