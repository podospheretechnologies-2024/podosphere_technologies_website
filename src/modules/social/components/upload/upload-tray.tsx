'use client';

import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  MoveLeft,
  MoveRight,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { cn } from '@/shared/lib/cn';
import { useFileDrop } from '../../hooks/use-file-drop';
import { useFocusBack } from '../../hooks/use-focus-back';
import { useUploadTray, type UploadTrayRules } from '../../hooks/use-upload-tray';
import { formatFileSize } from '../../lib/media.client';
import {
  sendState,
  sentIds,
  totalProgress,
  uploadResults,
  usable,
  type UploadEntry,
} from '../../lib/upload-queue';
import { DropOverlay } from './drop-overlay';
import { FilePreview, FileThumb } from './file-preview';

export interface TrayCaption {
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  placeholder?: string;
  /** Another text box than the plain one. It gets the id the tray gives it. */
  field?: (id: string) => ReactNode;
}

/** What did not go out when a send stopped half way. */
export interface PartlySent<R> {
  /** From the results `onSend` got. Only these stay, for another try. */
  left: R[];
  problem: string;
}

export interface UploadTrayProps<R> extends Omit<UploadTrayRules<R>, 'running'> {
  title: string;
  /** For "Add more": the types the file window of the browser offers. */
  accept: string;
  /**
   * `add`: a file uploads as soon as it is in the tray, so Send is quick.
   * `send`: nothing leaves the browser before Send. For places where the upload itself saves it.
   */
  startOn?: 'add' | 'send';
  sendLabel: (count: number) => string;
  caption?: TrayCaption;
  /** Under the large preview, for one file, e.g. its title. */
  details?: (entry: { id: string; file: File }, locked: boolean) => ReactNode;
  /** Something to know about a file that can be sent. `result` is null until it is uploaded. */
  remark?: (file: File, result: R | null) => string | null;
  /** Above Send, once for all files. */
  options?: (locked: boolean) => ReactNode;
  /** Why these files cannot be sent yet, e.g. a title is missing. */
  notReady?: (entries: { id: string; file: File }[]) => string | null;
  /** Another way for files that cannot be used here. They leave this tray. */
  elsewhere?: {
    label: (count: number) => string;
    fits: (file: File) => boolean;
    /** `nothingElse`: the tray is empty now, and closed. */
    onFiles: (files: File[], nothingElse: boolean) => void;
  };
  /**
   * Gets what `upload` gave for every file, in order. The tray closes after it, or shows why not.
   * With `PartlySent` it stays open with only what is left.
   */
  onSend: (results: R[]) => Promise<PartlySent<R> | void> | void;
  /** After sending and after giving up. */
  onClose: () => void;
}

export const CLOSE_TRAY_QUESTION = 'Throw away the files in this window?';

const files = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`;
const percent = (part: number) => `${Math.round(part * 100)}%`;

function statusText<R>({ status, progress }: UploadEntry<R>, startOn: 'add' | 'send'): string {
  switch (status) {
    case 'refused':
      return 'Cannot be used';
    case 'waiting':
      return startOn === 'send' ? 'Ready' : 'Waiting';
    case 'uploading':
      // Everything has left the browser; the server still checks and stores it.
      return progress >= 1 ? 'Finishing…' : `Uploading ${percent(progress)}`;
    case 'done':
      return startOn === 'send' ? 'Saved' : 'Uploaded';
    case 'failed':
      return 'Did not upload';
  }
}

/**
 * Many files at once, like WhatsApp Web: a large preview with a strip below it, more files by
 * picking, dropping or pasting, one caption and one Send. Each place gives its own upload, check
 * and limit, and mounts the tray only while it is open:
 *
 *   {files && <UploadTray initialFiles={files} … onClose={() => setFiles(null)} />}
 */
export function UploadTray<R>({
  title,
  accept,
  startOn = 'add',
  sendLabel,
  caption,
  details,
  remark,
  options,
  notReady,
  elsewhere,
  onSend,
  onClose,
  max,
  ...rules
}: UploadTrayProps<R>) {
  const captionId = useId();
  const body = useRef<HTMLFormElement>(null);
  const strip = useRef<HTMLUListElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** Send was pressed. It goes out once every upload is there, unless something is changed first. */
  const [wanted, setWanted] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>();
  const [draggedId, setDraggedId] = useState<string | null>(null);

  const tray = useUploadTray<R>({ ...rules, max, running: startOn === 'add' || wanted });
  const { entries, leftOut } = tray;
  const good = usable(entries);
  const state = sendState(entries);
  const uploaded = good.filter((entry) => entry.status === 'done').length;
  const failed = good.filter((entry) => entry.status === 'failed').map((entry) => entry.id);
  const refused = entries.length - good.length;
  const twice = good.filter((entry) => entry.duplicate).length;
  const movable = elsewhere
    ? entries.filter((entry) => entry.status === 'refused' && elsewhere.fits(entry.file))
    : [];
  const locked = sending || (wanted && state === 'busy');
  const index = Math.max(
    0,
    entries.findIndex((entry) => entry.id === selectedId)
  );
  const selected = entries[index];
  const selectedRemark =
    selected && selected.status !== 'refused' && remark?.(selected.file, selected.result);
  const missing = notReady?.(good) ?? null;
  /** Saved for good already, so taking it out of the tray would change nothing. */
  const isSaved = (entry: UploadEntry<R>) => startOn === 'send' && entry.status === 'done';

  const dropping = useFileDrop({ area: body, enabled: !sending, onFiles: add });

  useFocusBack();

  // Ready to type, but no keyboard over the preview on a phone.
  useEffect(() => {
    if (!window.matchMedia('(pointer: fine)').matches) return;
    (document.getElementById(captionId) ?? body.current)?.focus();
  }, [captionId]);

  useEffect(() => {
    strip.current?.children[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [index]);

  const deliver = useRef<() => Promise<void>>(undefined);
  useEffect(() => {
    deliver.current = async () => {
      setSending(true);
      setError(null);
      try {
        const rest = await onSend(uploadResults(entries));
        if (!rest) {
          onClose();
          return;
        }
        tray.remove(sentIds(entries, rest.left));
        setError(rest.problem);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'That did not work. Please try again.');
      }
      // Whatever is still here only goes out when Send is pressed again.
      setWanted(false);
      setSending(false);
    };
  });

  const goesOut = wanted && state === 'ready';
  useEffect(() => {
    if (goesOut) void deliver.current?.();
  }, [goesOut]);

  /** What is on screen is not what Send was pressed for any more, so it has to be pressed again. */
  function change(action: () => void) {
    if (sending) return;
    setWanted(false);
    setError(null);
    action();
  }

  function add(added: File[]) {
    change(() => {
      const first = tray.add(added);
      if (first) setSelectedId(first);
    });
  }

  function remove(id: string) {
    const at = entries.findIndex((entry) => entry.id === id);
    change(() => {
      if (id === selected?.id) setSelectedId((entries[at + 1] ?? entries[at - 1])?.id);
      tray.remove([id]);
    });
  }

  function move(id: string, to: number) {
    change(() => tray.move(id, to));
  }

  function step(by: number) {
    const next = entries[index + by];
    if (next) setSelectedId(next.id);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (locked || missing || state === 'nothing') return;
    setError(null);
    setWanted(true);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement;
    const field = target.closest('textarea, input, select, video');
    // In a text the arrows move the caret; an empty caption has nowhere to move it to.
    if (field && (field as HTMLTextAreaElement).value !== '') return;
    event.preventDefault();
    const by = event.key === 'ArrowLeft' ? -1 : 1;
    if (event.altKey && selected) move(selected.id, index + by);
    else step(by);
  }

  function mayClose(): boolean {
    if (sending) return false;
    return good.every(isSaved) || window.confirm(CLOSE_TRAY_QUESTION);
  }

  const notes = [
    leftOut.length > 0 &&
      `${max > 0 ? `Only ${files(max)} fit here.` : 'There is no room for more files.'} Left out: ${leftOut.slice(0, 3).join(', ')}${
        leftOut.length > 3 ? ` and ${leftOut.length - 3} more` : ''
      }.`,
    refused > 0 && good.length > 0 && `${files(refused)} cannot be used and will be left out.`,
    twice > 0 && `${files(twice)} ${twice === 1 ? 'is' : 'are'} in here twice.`,
  ].filter((note): note is string => Boolean(note));

  return (
    <Modal open size="full" title={title} onClose={onClose} mayClose={mayClose}>
      <form
        ref={body}
        tabIndex={-1}
        aria-label={title}
        onSubmit={submit}
        onKeyDown={onKeyDown}
        className="flex min-h-0 flex-1 flex-col gap-2 outline-none sm:gap-3"
      >
        <div className="bg-background relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl p-2 sm:p-4">
          {!selected ? (
            <p className="text-muted-foreground text-sm">Drop files here, or press Add more.</p>
          ) : (
            <>
              <div className="flex h-full w-full items-center justify-center sm:px-12">
                <FilePreview key={selected.id} file={selected.file}>
                  {selected.status === 'refused' && (
                    <>
                      <p className="text-danger max-w-md text-sm">{selected.problem}</p>
                      {elsewhere?.fits(selected.file) && (
                        <Button
                          onClick={() => {
                            const all = movable.map((entry) => entry.file);
                            tray.remove(movable.map((entry) => entry.id));
                            const nothingElse = all.length === entries.length;
                            if (nothingElse) onClose();
                            elsewhere.onFiles(all, nothingElse);
                          }}
                        >
                          {elsewhere.label(movable.length)}
                        </Button>
                      )}
                    </>
                  )}
                </FilePreview>
              </div>
              {entries.length > 1 && (
                <>
                  <RoundButton
                    label="Previous file"
                    className="left-2"
                    disabled={index === 0}
                    onClick={() => step(-1)}
                  >
                    <ChevronLeft className="size-5" />
                  </RoundButton>
                  <RoundButton
                    label="Next file"
                    className="right-2"
                    disabled={index === entries.length - 1}
                    onClick={() => step(1)}
                  >
                    <ChevronRight className="size-5" />
                  </RoundButton>
                </>
              )}
            </>
          )}
        </div>

        {selected && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm font-semibold tabular-nums">
              {index + 1} of {entries.length}
            </span>
            <span className="min-w-0 flex-1 basis-40 text-sm" aria-live="polite">
              <span className="block truncate font-medium">{selected.file.name}</span>
              <span
                className={cn(
                  'text-xs',
                  selected.status === 'failed' || selected.status === 'refused'
                    ? 'text-danger'
                    : 'text-muted-foreground'
                )}
              >
                {formatFileSize(selected.file.size)} · {statusText(selected, startOn)}
                {selected.status === 'failed' && `. ${selected.problem}`}
                {selected.duplicate && ' · You added this file twice'}
              </span>
              {selectedRemark && (
                <span className="text-warning block text-xs">{selectedRemark}</span>
              )}
            </span>
            <span className="flex items-center gap-0.5">
              {selected.status === 'failed' && (
                <ToolButton
                  label="Try this file again"
                  disabled={locked}
                  onClick={() => change(() => tray.retry([selected.id]))}
                >
                  <RotateCcw className="size-4" />
                </ToolButton>
              )}
              {selected.status === 'uploading' && (
                <ToolButton
                  label="Stop this upload"
                  disabled={sending}
                  onClick={() => change(() => tray.cancel(selected.id))}
                >
                  <X className="size-4" />
                </ToolButton>
              )}
              {entries.length > 1 && (
                <>
                  <ToolButton
                    label="Move this file earlier"
                    disabled={locked || index === 0}
                    onClick={() => move(selected.id, index - 1)}
                  >
                    <MoveLeft className="size-4" />
                  </ToolButton>
                  <ToolButton
                    label="Move this file later"
                    disabled={locked || index === entries.length - 1}
                    onClick={() => move(selected.id, index + 1)}
                  >
                    <MoveRight className="size-4" />
                  </ToolButton>
                </>
              )}
              {!isSaved(selected) && (
                <ToolButton
                  label={`Remove ${selected.file.name}`}
                  disabled={locked}
                  onClick={() => remove(selected.id)}
                >
                  <Trash2 className="size-4" />
                </ToolButton>
              )}
            </span>
          </div>
        )}

        {selected && selected.status !== 'refused' && details && (
          <div>{details(selected, locked || isSaved(selected))}</div>
        )}

        <div className="flex shrink-0 items-center gap-2">
          <ul ref={strip} aria-label="Files" className="flex min-w-0 gap-2 overflow-x-auto p-1">
            {entries.map((entry, at) => (
              <li key={entry.id} className="shrink-0">
                <button
                  type="button"
                  draggable={!locked && entries.length > 1}
                  aria-current={at === index}
                  aria-label={`File ${at + 1}, ${entry.file.name}, ${statusText(entry, startOn)}`}
                  title={entry.file.name}
                  onClick={() => setSelectedId(entry.id)}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', entry.file.name);
                    setDraggedId(entry.id);
                    setSelectedId(entry.id);
                  }}
                  onDragEnter={() => {
                    if (draggedId && draggedId !== entry.id) move(draggedId, at);
                  }}
                  onDragOver={(event) => {
                    if (draggedId) event.preventDefault();
                  }}
                  onDrop={(event) => {
                    if (draggedId) event.preventDefault();
                  }}
                  onDragEnd={() => setDraggedId(null)}
                  className={cn(
                    'bg-surface-muted relative block size-14 overflow-hidden rounded-lg ring-2 transition sm:size-16',
                    at === index ? 'ring-primary' : 'hover:ring-border ring-transparent',
                    draggedId === entry.id && 'opacity-50'
                  )}
                >
                  <FileThumb file={entry.file} />
                  <ThumbStatus entry={entry} />
                </button>
              </li>
            ))}
          </ul>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            accept={accept}
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? []);
              event.target.value = '';
              if (picked.length > 0) add(picked);
            }}
          />
          <button
            type="button"
            disabled={locked || good.length >= max}
            title={good.length >= max ? `Only ${files(max)} fit here` : undefined}
            onClick={() => picker.current?.click()}
            className="border-border text-muted-foreground hover:border-primary hover:text-foreground flex size-14 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed text-[10px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 sm:size-16"
          >
            <Plus aria-hidden className="size-5" />
            Add more
          </button>
        </div>

        {notes.length > 0 && (
          <p role="status" className="text-warning text-xs">
            {notes.join(' ')}
          </p>
        )}

        {state === 'busy' && (startOn === 'add' || wanted) && (
          <div
            role="progressbar"
            aria-label="All uploads"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(totalProgress(entries) * 100)}
            className="bg-surface-muted h-1.5 shrink-0 overflow-hidden rounded-full"
          >
            <div
              className="bg-primary h-full transition-[width]"
              style={{ width: percent(totalProgress(entries)) }}
            />
          </div>
        )}

        {options?.(locked)}

        {(error || (wanted && failed.length > 0 && state === 'failed')) && (
          <div role="alert" className="text-danger flex flex-wrap items-center gap-2 text-sm">
            {error ??
              `${files(failed.length)} did not upload${
                startOn === 'add'
                  ? ', so nothing was sent yet.'
                  : good.length > failed.length
                    ? '. The others are saved.'
                    : '.'
              }`}
            {!error && (
              <>
                <Button size="sm" variant="secondary" onClick={() => tray.retry(failed)}>
                  {startOn === 'add' ? 'Try again and send' : 'Try again'}
                </Button>
                {good.length > failed.length && (
                  <Button size="sm" variant="secondary" onClick={() => tray.remove(failed)}>
                    {startOn === 'add' ? 'Send without' : 'Go on without'}{' '}
                    {failed.length === 1 ? 'it' : 'them'}
                  </Button>
                )}
              </>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2">
          {caption && (
            <div className="min-w-0 flex-1 basis-52">
              <label htmlFor={captionId} className="sr-only">
                Caption
              </label>
              {caption.field ? (
                caption.field(captionId)
              ) : (
                <textarea
                  id={captionId}
                  rows={1}
                  value={caption.value}
                  maxLength={caption.maxLength}
                  placeholder={caption.placeholder ?? 'Add a caption'}
                  readOnly={sending}
                  onChange={(event) => caption.onChange(event.target.value)}
                  className="border-border bg-background block max-h-32 min-h-10 w-full resize-y rounded-lg border px-3 py-2 text-sm"
                />
              )}
            </div>
          )}
          <p
            className="text-muted-foreground mr-auto self-center text-xs tabular-nums"
            aria-live="polite"
          >
            {missing ??
              (state === 'busy' && (startOn === 'add' || wanted)
                ? `${uploaded} of ${good.length} uploaded`
                : '')}
          </p>
          {locked && !sending && (
            <Button variant="secondary" onClick={() => setWanted(false)}>
              Wait, not yet
            </Button>
          )}
          <Button
            type="submit"
            disabled={locked || state === 'nothing' || missing !== null || (wanted && !error)}
          >
            <Send aria-hidden className="size-4" />
            {sending
              ? 'One moment…'
              : locked
                ? startOn === 'send'
                  ? 'Uploading…'
                  : 'Goes out when uploaded'
                : sendLabel(good.length)}
          </Button>
        </div>
      </form>
      <DropOverlay shown={dropping} />
    </Modal>
  );
}

function RoundButton({
  label,
  className,
  disabled,
  onClick,
  children,
}: {
  label: string;
  className: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'absolute top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white transition hover:bg-black/80 disabled:opacity-25',
        className
      )}
    >
      {children}
    </button>
  );
}

function ToolButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="text-muted-foreground hover:bg-surface-muted hover:text-foreground flex size-9 items-center justify-center rounded-lg transition disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function ThumbStatus<R>({ entry: { status, progress } }: { entry: UploadEntry<R> }) {
  if (status === 'waiting') return null;
  if (status === 'done') {
    return (
      <span className="bg-success absolute right-0.5 bottom-0.5 flex size-4 items-center justify-center rounded-full text-white">
        <Check aria-hidden className="size-3" strokeWidth={3} />
      </span>
    );
  }
  if (status === 'uploading') {
    return (
      <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-[11px] font-semibold text-white tabular-nums">
        {percent(progress)}
      </span>
    );
  }
  return (
    <span className="bg-danger/60 absolute inset-0 flex items-center justify-center text-white">
      <CircleAlert aria-hidden className="size-6" />
    </span>
  );
}
