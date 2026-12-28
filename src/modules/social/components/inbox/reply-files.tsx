'use client';

import { FileWarning, LoaderCircle, Paperclip, X } from 'lucide-react';
import { useRef } from 'react';
import { cn } from '@/shared/lib/cn';
import { INBOX_FILE_TYPES } from '../../config/inbox';
import type { ReplyFiles } from '../../hooks/use-inbox-files';

/** The paperclip next to the text box. */
export function AttachButton({
  onPick,
  disabled,
  blockedReason,
}: {
  onPick: (picked: File[]) => void;
  disabled: boolean;
  /** Why no file can go in this chat now, or null. */
  blockedReason: string | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const label = blockedReason ?? 'Attach photos, a video or a PDF';
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        accept={INBOX_FILE_TYPES.join(',')}
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = '';
          if (picked.length > 0) onPick(picked);
        }}
      />
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={disabled || blockedReason !== null}
        onClick={() => inputRef.current?.click()}
        className="text-muted-foreground hover:bg-surface-muted hover:text-foreground flex size-10 shrink-0 items-center justify-center rounded-lg disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Paperclip className="size-4" aria-hidden />
      </button>
    </>
  );
}

/** The files that go out with the next message. */
export function ReplyFileChips({ tray, sending }: { tray: ReplyFiles; sending: boolean }) {
  const notes = tray.files.filter(({ note }) => note);
  return (
    <>
      {tray.files.length > 0 && (
        <ul aria-label="Files to send" className="mb-2 flex flex-wrap gap-2">
          {tray.files.map(({ id, name, status }) => (
            <li
              key={id}
              className={cn(
                'border-border bg-surface-muted flex max-w-full items-center gap-2 rounded-lg border px-2 py-1 text-xs',
                status === 'failed' && 'border-danger text-danger'
              )}
            >
              {status === 'uploading' && (
                <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden />
              )}
              {status === 'failed' && <FileWarning className="size-3.5 shrink-0" aria-hidden />}
              <span className="max-w-48 min-w-0 truncate">{name}</span>
              <span className="sr-only">
                {status === 'uploading' && 'is uploading'}
                {status === 'failed' && 'could not be uploaded'}
              </span>
              <button
                type="button"
                aria-label={`Remove ${name}`}
                disabled={sending}
                onClick={() => tray.remove(id)}
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {notes.map(({ id, name, status, note }) => (
        <p
          key={id}
          role={status === 'failed' ? 'alert' : undefined}
          className={cn('mb-2 text-xs', status === 'failed' ? 'text-danger' : 'text-warning')}
        >
          {name}: {note}
        </p>
      ))}
      {tray.problem && (
        <p role="alert" className="text-danger mb-2 text-xs">
          {tray.problem}
        </p>
      )}
    </>
  );
}
