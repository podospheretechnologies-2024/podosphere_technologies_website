'use client';

import { ChevronLeft, ChevronRight, FileText, ImageOff } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import type { InboxMediaItem } from '../../types/inbox';

/**
 * Pictures, videos and files of a chat message. The server only passes on our own files and Meta's.
 * Meta's addresses stop working after some time, so every one of them can fail to load.
 */
export function MessageMedia({ media }: { media: InboxMediaItem[] }) {
  const [open, setOpen] = useState<number | null>(null);
  if (media.length === 0) return null;
  const images = media.filter(({ type }) => type === 'image');
  const others = media.filter(({ type }) => type !== 'image');

  return (
    <div className="my-1 space-y-1">
      {images.length > 0 && (
        <div
          className={cn(
            images.length > 1 && 'grid w-64 max-w-full gap-1',
            images.length > 1 &&
              (images.length === 2 || images.length === 4 ? 'grid-cols-2' : 'grid-cols-3')
          )}
        >
          {images.map((image, index) => (
            <Thumbnail
              // The same picture can be there twice; the order never changes.
              key={`${index}-${image.url}`}
              image={image}
              label={
                images.length > 1 ? `Open picture ${index + 1} of ${images.length}` : 'Open picture'
              }
              single={images.length === 1}
              onOpen={() => setOpen(index)}
            />
          ))}
        </div>
      )}
      {others.map((item, index) => (
        <OtherMedia key={`${index}-${item.url}`} item={item} />
      ))}
      {open !== null && (
        <FullView images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}

function Gone({ text, className }: { text: string; className?: string }) {
  return (
    <span
      className={cn(
        'border-border bg-surface-muted text-muted-foreground flex items-center justify-center gap-2 rounded-lg border px-3 py-4 text-center text-xs',
        className
      )}
    >
      <ImageOff className="size-4 shrink-0" aria-hidden />
      {text}
    </span>
  );
}

function Thumbnail({
  image,
  label,
  single,
  onOpen,
}: {
  image: InboxMediaItem;
  label: string;
  single: boolean;
  onOpen: () => void;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <Gone
        text="Picture no longer available"
        className={cn(!single && 'aspect-square flex-col px-1')}
      />
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      className={cn(
        'bg-surface-muted block max-w-full overflow-hidden rounded-lg',
        !single && 'aspect-square'
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- Meta's or an uploaded file */}
      <img
        src={image.url}
        alt={image.name ?? 'Picture in the chat'}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={single ? 'max-h-64 max-w-full object-contain' : 'size-full object-cover'}
      />
    </button>
  );
}

function OtherMedia({ item }: { item: InboxMediaItem }) {
  const [failed, setFailed] = useState(false);
  if (item.type === 'video') {
    if (failed) return <Gone text="Video no longer available" />;
    return (
      <video
        src={item.url}
        controls
        playsInline
        preload="metadata"
        aria-label={item.name ?? 'Video in the chat'}
        onError={() => setFailed(true)}
        className="max-h-64 max-w-full rounded-lg bg-black"
      />
    );
  }
  if (item.type === 'audio') {
    if (failed) return <Gone text="Audio no longer available" />;
    return (
      <audio
        src={item.url}
        controls
        preload="metadata"
        aria-label={item.name ?? 'Audio in the chat'}
        onError={() => setFailed(true)}
        className="w-64 max-w-full"
      />
    );
  }
  return (
    <a
      href={item.url}
      target="_blank"
      rel="noopener noreferrer"
      className="border-border bg-surface text-foreground hover:bg-surface-muted flex max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-xs"
    >
      <FileText className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 truncate font-medium">{item.name ?? 'Open file'}</span>
    </a>
  );
}

function FullView({
  images,
  index,
  onIndex,
  onClose,
}: {
  images: InboxMediaItem[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const image = images[index];
  const many = images.length > 1;
  const step = (by: number) => onIndex((index + by + images.length) % images.length);

  return (
    <Modal
      open
      size="lg"
      title={many ? `Picture ${index + 1} of ${images.length}` : 'Picture'}
      onClose={onClose}
    >
      {failed === image.url ? (
        <Gone text="Picture no longer available" className="py-16" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- Meta's or an uploaded file
        <img
          src={image.url}
          alt={image.name ?? 'Picture in the chat'}
          referrerPolicy="no-referrer"
          onError={() => setFailed(image.url)}
          className="mx-auto max-h-[70vh] max-w-full object-contain"
        />
      )}
      {many && (
        <div className="mt-3 flex justify-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => step(-1)} aria-label="Previous">
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="secondary" size="sm" onClick={() => step(1)} aria-label="Next">
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}
    </Modal>
  );
}
