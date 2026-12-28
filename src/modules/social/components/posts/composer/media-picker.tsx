'use client';

import { Upload } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import {
  DEFAULT_MEDIA_FORMAT,
  MEDIA_ALLOWED_MIME_TYPES,
  MEDIA_FORMAT_OPTIONS,
  type MediaFormat,
} from '../../../config/media';
import { POST_MAX_MEDIA } from '../../../config/posts';
import { useMediaLibrary } from '../../../hooks/use-media-library';
import { useMediaUpload } from '../../../hooks/use-media-upload';
import type { MediaItem } from '../../../types/media';
import type { PostMedia } from '../../../types/post';
import { MediaThumb } from './media-thumb';

const SEARCH_DEBOUNCE_MS = 300;

/**
 * MOV and PDF can be picked too, only to be told what to do with them. HEIC is left out on purpose:
 * without it an iPhone turns its photos into JPG by itself.
 */
const FILE_INPUT_TYPES = [...MEDIA_ALLOWED_MIME_TYPES, 'video/quicktime', 'application/pdf'].join(
  ','
);

interface MediaPickerProps {
  open: boolean;
  alreadySelected: readonly PostMedia[];
  /** The client the post is for, so that uploads belong to them. */
  clientId?: string | null;
  /** One picture for something else than the files of the post, e.g. "the YouTube thumbnail". */
  onePictureFor?: string;
  onClose: () => void;
  onInsert: (media: PostMedia[]) => void;
}

function toPostMedia(media: MediaItem, format: MediaFormat): PostMedia {
  return {
    id: media.id,
    url: media.url,
    type: media.type,
    format,
    alt: media.alt,
    mimeType: media.mimeType,
    width: media.width,
    height: media.height,
    fileSize: media.fileSize,
  };
}

export function MediaPicker({
  open,
  alreadySelected,
  clientId,
  onePictureFor,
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
  onClose,
  onInsert,
}: Omit<MediaPickerProps, 'open'>) {
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<MediaItem[]>([]);
  const [format, setFormat] = useState<MediaFormat>(DEFAULT_MEDIA_FORMAT);
  const [errors, setErrors] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { data, error, isLoading } = useMediaLibrary(page, search);
  const { uploadFiles, progress } = useMediaUpload();

  const attachedIds = new Set(alreadySelected.map((item) => item.id));
  const max = onePictureFor ? 1 : POST_MAX_MEDIA;
  const limit = onePictureFor ? 'Pick one picture' : `A post can have ${POST_MAX_MEDIA} files`;
  const remaining = max - alreadySelected.length;
  const pages = data?.pages ?? 0;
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

  async function upload(files: File[]) {
    if (files.length === 0 || progress) return;
    const room = remaining - selected.length;
    if (room <= 0) {
      setErrors([`${limit}. Take one out first.`]);
      return;
    }
    // More files than fit are not uploaded at all, so nobody wonders where they went.
    const skipped = files.slice(room).map((file) => file.name);
    setErrors([]);
    const result = await uploadFiles(files.slice(0, room), DEFAULT_MEDIA_FORMAT, clientId);
    setErrors([
      ...result.errors,
      ...(skipped.length > 0 ? [`${limit}. Not uploaded: ${skipped.join(', ')}`] : []),
    ]);
    if (result.uploaded.length > 0) {
      setSelected((current) => [...current, ...result.uploaded].slice(0, remaining));
      setSearchInput('');
      setSearch('');
      setPage(1);
    }
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void upload(Array.from(event.dataTransfer.files));
  }

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <div
        className={cn(
          'mb-4 flex flex-wrap items-center gap-3 rounded-xl border-2 border-dashed p-4 transition',
          dragging ? 'border-primary bg-primary/10' : 'border-border'
        )}
      >
        <input
          ref={inputRef}
          type="file"
          multiple={!onePictureFor}
          accept={FILE_INPUT_TYPES}
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            void upload(files);
          }}
        />
        <Button onClick={() => inputRef.current?.click()} disabled={progress !== null}>
          <Upload className="size-4" />
          {progress ? `Uploading ${progress.current} of ${progress.total}…` : 'Upload files'}
        </Button>
        <p className="text-muted-foreground min-w-0 flex-1 basis-48 text-sm" aria-live="polite">
          {progress
            ? 'Keep this window open until the upload is done.'
            : 'Or drop them here. JPG or PNG up to 10 MB, MP4 up to 1 GB.'}
        </p>
      </div>

      {errors.length > 0 && (
        <ul
          role="alert"
          className="border-danger/40 bg-danger/10 text-danger mb-4 list-inside list-disc space-y-1 rounded-lg border p-3 text-sm"
        >
          {errors.map((message, index) => (
            <li key={`${index}-${message}`} className="break-words">
              {message}
            </li>
          ))}
        </ul>
      )}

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
          {alreadySelected.length + selected.length} of {max} {max === 1 ? 'file' : 'files'}
        </p>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          onClick={() => onInsert(selected.map((item) => toPostMedia(item, chosenFormat)))}
          disabled={selected.length === 0 || progress !== null}
        >
          {onePictureFor
            ? 'Use this picture'
            : selected.length > 1
              ? `Add ${selected.length} files`
              : 'Add to post'}
        </Button>
      </div>
    </div>
  );
}
