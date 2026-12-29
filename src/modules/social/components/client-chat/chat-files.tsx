'use client';

import { ChevronLeft, ChevronRight, Download, FileText } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { useFocusBack } from '../../hooks/use-focus-back';
import { formatFileSize } from '../../lib/media.client';
import { isSafeFileUrl } from '../../lib/safe-url';
import type { ChatFile } from '../../types/client-chat';

/** Pictures shown in a message. The last one says how many more there are. */
const TILES = 4;

/** The files of one message: pictures as a grid that opens large, everything else as a link. */
export function ChatFiles({ files }: { files: ChatFile[] }) {
  const [openAt, setOpenAt] = useState<number | null>(null);
  const safe = files.filter((file) => isSafeFileUrl(file.url));
  const pictures = safe.filter((file) => file.mimeType.startsWith('image/'));
  const others = safe.filter((file) => !file.mimeType.startsWith('image/'));
  if (safe.length === 0) return null;

  const [only] = pictures;
  const more = pictures.length - TILES;
  return (
    <div className="space-y-1.5">
      {pictures.length === 1 && (
        <button
          type="button"
          aria-label={`Open ${only!.name}`}
          onClick={() => setOpenAt(0)}
          className="border-border block max-w-full overflow-hidden rounded-lg border"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- uploaded file */}
          <img src={only!.url} alt={only!.name} className="max-h-60 max-w-full object-contain" />
        </button>
      )}
      {pictures.length > 1 && (
        <ul className="grid w-64 max-w-full grid-cols-2 gap-1 overflow-hidden rounded-lg sm:w-72">
          {pictures.slice(0, TILES).map((picture, index) => {
            const isLast = index === TILES - 1 && more > 0;
            return (
              <li
                key={`${index}-${picture.url}`}
                className={cn(pictures.length === 3 && index === 0 && 'col-span-2')}
              >
                <button
                  type="button"
                  aria-label={
                    isLast
                      ? `Open picture ${index + 1} of ${pictures.length}, ${more} more after it`
                      : `Open picture ${index + 1} of ${pictures.length}`
                  }
                  onClick={() => setOpenAt(index)}
                  className={cn(
                    'bg-surface relative block w-full overflow-hidden',
                    pictures.length === 3 && index === 0 ? 'aspect-[2/1]' : 'aspect-square'
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- uploaded file */}
                  <img src={picture.url} alt="" loading="lazy" className="size-full object-cover" />
                  {isLast && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-2xl font-semibold text-white">
                      +{more}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {others.map((file, index) => (
        <a
          key={`${index}-${file.url}`}
          href={file.url}
          target="_blank"
          rel="noopener noreferrer"
          className="border-border bg-surface text-foreground hover:bg-surface-muted flex max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-xs"
        >
          <FileText aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted-foreground shrink-0">{formatFileSize(file.size)}</span>
        </a>
      ))}
      {openAt !== null && (
        <PictureViewer pictures={pictures} startAt={openAt} onClose={() => setOpenAt(null)} />
      )}
    </div>
  );
}

const ARROW =
  'absolute top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white transition hover:bg-black/80 disabled:opacity-25';

function PictureViewer({
  pictures,
  startAt,
  onClose,
}: {
  pictures: ChatFile[];
  startAt: number;
  onClose: () => void;
}) {
  useFocusBack();
  const [index, setIndex] = useState(startAt);
  const at = Math.min(index, pictures.length - 1);
  const picture = pictures[at]!;

  function step(by: number) {
    setIndex(Math.min(Math.max(at + by, 0), pictures.length - 1));
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    step(event.key === 'ArrowLeft' ? -1 : 1);
  }

  return (
    <Modal open size="full" title={picture.name} onClose={onClose}>
      <div className="flex min-h-0 flex-1 flex-col gap-3" onKeyDown={onKeyDown}>
        <div className="bg-background relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl p-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- uploaded file */}
          <img
            key={picture.url}
            src={picture.url}
            alt={picture.name}
            className="max-h-full max-w-full object-contain"
          />
          {pictures.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Previous picture"
                disabled={at === 0}
                onClick={() => step(-1)}
                className={cn(ARROW, 'left-2')}
              >
                <ChevronLeft className="size-6" />
              </button>
              <button
                type="button"
                autoFocus
                aria-label="Next picture"
                disabled={at === pictures.length - 1}
                onClick={() => step(1)}
                className={cn(ARROW, 'right-2')}
              >
                <ChevronRight className="size-6" />
              </button>
            </>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="tabular-nums" aria-live="polite">
            {at + 1} of {pictures.length}
          </span>
          <a
            href={picture.url}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:bg-surface-muted flex h-9 items-center gap-2 rounded-lg px-3 font-medium"
          >
            <Download aria-hidden className="size-4" />
            Open the original
          </a>
        </div>
      </div>
    </Modal>
  );
}
