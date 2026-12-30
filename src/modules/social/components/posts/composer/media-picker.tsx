'use client';

import { Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import {
  DEFAULT_MEDIA_FORMAT,
  MEDIA_FORMAT_OPTIONS,
  POST_FILE_INPUT_TYPES,
  type MediaFormat,
} from '../../../config/media';
import { POST_MAX_MEDIA } from '../../../config/posts';
import { useFileDrop } from '../../../hooks/use-file-drop';
import { useMediaLibrary } from '../../../hooks/use-media-library';
import { toPostMedia } from '../../../lib/post-media';
import type { MediaItem } from '../../../types/media';
import type { PostMedia } from '../../../types/post';
import { DropOverlay } from '../../upload/drop-overlay';
import { MediaThumb } from './media-thumb';
import { MediaTray, type MediaTrayProps } from './media-tray';

const SEARCH_DEBOUNCE_MS = 300;

interface MediaPickerProps {
  open: boolean;
  alreadySelected: readonly PostMedia[];
  /** The client the post is for, so that uploads belong to them. */
  clientId?: string | null;
  /** One picture for something else than the files of the post, e.g. "the YouTube thumbnail". */
  onePictureFor?: string;
  /** Where PDFs can go instead, as a post cannot have them. */
  onPdfs?: (files: File[]) => void;
  onClose: () => void;
  onInsert: (media: PostMedia[]) => void;
}

export function MediaPicker({
  open,
  alreadySelected,
  clientId,
  onePictureFor,
  onPdfs,
  onClose,
  onInsert,
}: MediaPickerProps) {
  return (
    <Modal
      open={open}
      size="lg"
      title={onePictureFor ? 'Choose a picture' : 'Add pictures or videos'}
      description={
        onePictureFor
          ? `Upload a picture or pick one from the media library for ${onePictureFor}.`
          : `Upload new files or pick them from the media library. A post can have ${POST_MAX_MEDIA}.`
      }
      onClose={onClose}
    >
      {open && (
        <MediaPickerBody
          alreadySelected={alreadySelected}
          clientId={clientId}
          onePictureFor={onePictureFor}
          onPdfs={
            onPdfs &&
            ((files, nothingElse) => {
              // Pictures that were picked or uploaded with the PDFs wait here for "Add to post".
              if (nothingElse) onClose();
              onPdfs(files);
            })
          }
          onClose={onClose}
          onInsert={(media) => {
            onInsert(media);
            onClose();
          }}
        />
      )}
    </Modal>
  );
}

// Mounted only while the picker is open, so the library is fetched on demand
// and the selection starts empty every time.
function MediaPickerBody({
  alreadySelected,
  clientId,
  onePictureFor,
  onPdfs,
  onClose,
  onInsert,
}: Omit<MediaPickerProps, 'open' | 'onPdfs'> & Pick<MediaTrayProps, 'onPdfs'>) {
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<MediaItem[]>([]);
  const [format, setFormat] = useState<MediaFormat>(DEFAULT_MEDIA_FORMAT);
  /** Files from this computer, in the tray on top of this window. */
  const [files, setFiles] = useState<File[] | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { data, error, isLoading } = useMediaLibrary(page, search);

  const attachedIds = new Set(alreadySelected.map((item) => item.id));
  const max = onePictureFor ? 1 : POST_MAX_MEDIA;
  const remaining = max - alreadySelected.length;
  const pages = data?.pages ?? 0;
  const hasWrongKind = Boolean(onePictureFor) && selected.some(({ type }) => type === 'video');
  const isCarousel = alreadySelected.length + selected.length > 1;
  const noVideo = selected.length > 0 && selected[0].type !== 'video';
  const chosenFormat = isCarousel || (format === 'reel' && noVideo) ? DEFAULT_MEDIA_FORMAT : format;

  useEffect(() => {
    const timeout = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [searchInput]);

  function toggle(media: MediaItem) {
    setSelected((current) =>
      current.some((item) => item.id === media.id)
        ? current.filter((item) => item.id !== media.id)
        : current.length < remaining
          ? [...current, media]
          : current
    );
  }

  const room = remaining - selected.length;
  const dropping = useFileDrop({
    area: areaRef,
    enabled: !files && room > 0,
    onFiles: setFiles,
  });

  return (
    <div ref={areaRef}>
      <div className="border-border mb-4 flex flex-wrap items-center gap-3 rounded-xl border-2 border-dashed p-4">
        <input
          ref={inputRef}
          type="file"
          multiple={!onePictureFor}
          accept={POST_FILE_INPUT_TYPES}
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(event) => {
            const picked = Array.from(event.target.files ?? []);
            event.target.value = '';
            if (picked.length > 0) setFiles(picked);
          }}
        />
        <Button onClick={() => inputRef.current?.click()} disabled={room <= 0}>
          <Upload className="size-4" />
          Upload files
        </Button>
        <p className="text-muted-foreground min-w-0 flex-1 basis-48 text-sm">
          {room > 0
            ? 'Or drop or paste them here. JPG or PNG up to 10 MB, MP4 up to 1 GB.'
            : 'This is all that fits. Take one out to upload another.'}
        </p>
      </div>

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className={cn(onePictureFor && 'hidden')}>
          <p className="text-muted-foreground mb-2 text-xs font-medium">Publish as</p>
          <div
            role="radiogroup"
            aria-label="Publish as"
            className="bg-surface-muted/50 flex w-fit flex-wrap gap-1 rounded-lg p-1"
          >
            {MEDIA_FORMAT_OPTIONS.map((option) => {
              const reason =
                option.value === 'post'
                  ? null
                  : isCarousel
                    ? 'Several files go out as one carousel post.'
                    : option.value === 'reel' && noVideo
                      ? 'Reels need a video. Select a video first.'
                      : null;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={chosenFormat === option.value}
                  disabled={reason !== null}
                  title={reason ?? option.label}
                  onClick={() => setFormat(option.value)}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-40',
                    chosenFormat === option.value
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-muted-foreground hover:bg-surface-muted hover:text-foreground'
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
        <Input
          type="search"
          placeholder="Search by file name"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          className="w-full sm:w-56"
          aria-label="Search media"
        />
      </div>

      {error && !data ? (
        <p className="text-danger text-sm">Could not load media.</p>
      ) : isLoading && !data ? (
        <p className="text-muted-foreground text-sm">Loading media…</p>
      ) : data && data.results.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {search
            ? 'No file with that name.'
            : 'The media library is empty. Upload your first file.'}
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">
          {data?.results.map((media) => {
            const order = selected.findIndex((item) => item.id === media.id) + 1;
            const attached = attachedIds.has(media.id);
            const name = media.customerId ? media.name : `${media.name}, shared by the agency`;
            return (
              <button
                key={media.id}
                type="button"
                onClick={() => toggle(media)}
                disabled={attached || (order === 0 && selected.length >= remaining)}
                aria-pressed={order > 0}
                aria-label={attached ? `${name}, already in the post` : name}
                title={attached ? 'Already in the post' : name}
                className={cn(
                  'bg-surface-muted relative aspect-square overflow-hidden rounded-lg border-2 transition disabled:cursor-not-allowed disabled:opacity-40',
                  order > 0 ? 'border-primary' : 'hover:border-border border-transparent'
                )}
              >
                <MediaThumb media={media} sizes="160px" />
                {!media.customerId && (
                  <span className="absolute top-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
                    Shared
                  </span>
                )}
                {order > 0 && (
                  <span className="bg-primary text-primary-foreground absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full text-xs font-semibold">
                    {alreadySelected.length + order}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {pages > 1 && (
        <div className="mt-5 flex items-center justify-center gap-3">
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span className="text-muted-foreground text-sm">
            Page {page} of {pages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        <p className="text-muted-foreground mr-auto text-sm" aria-live="polite">
          {hasWrongKind
            ? 'Choose a picture, not a video.'
            : `${alreadySelected.length + selected.length} of ${max} ${max === 1 ? 'file' : 'files'}`}
        </p>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          onClick={() => onInsert(selected.map((item) => toPostMedia(item, chosenFormat)))}
          disabled={selected.length === 0 || hasWrongKind}
        >
          {onePictureFor
            ? 'Use this picture'
            : selected.length > 1
              ? `Add ${selected.length} files`
              : 'Add to post'}
        </Button>
      </div>

      <DropOverlay shown={dropping} />
      {files && (
        <MediaTray
          files={files}
          max={room}
          clientId={clientId}
          onlyPictures={Boolean(onePictureFor)}
          sendLabel={(count) =>
            onePictureFor
              ? 'Use this picture'
              : count + selected.length > 1
                ? `Add ${count + selected.length} files to the post`
                : 'Add to post'
          }
          onPdfs={
            onPdfs && ((pdfs, nothingElse) => onPdfs(pdfs, nothingElse && selected.length === 0))
          }
          onSend={(uploaded) =>
            onInsert([...selected, ...uploaded].map((item) => toPostMedia(item, chosenFormat)))
          }
          onClose={() => setFiles(null)}
        />
      )}
    </div>
  );
}
