'use client';

import { Paperclip, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { CHAT_FILE_TYPES, CHAT_MAX_FILES, CHAT_TEXT_MAX_LENGTH } from '../../config/client-chat';
import { chatFileProblem, uploadChatFile } from '../../lib/client-chat.client';
import type { UploadedChatFile } from '../../types/client-chat';

export interface ChatDraft {
  text: string;
  files: UploadedChatFile[];
}

/** Unsent texts by chat, kept while the page is open. */
export type ChatDrafts = Map<string, ChatDraft>;

export interface ComposerFieldProps {
  id: string;
  value: string;
  maxLength: number;
  placeholder: string;
  sending: boolean;
  onChange: (text: string) => void;
}

interface ComposerFormProps<M> {
  /** API of this chat. Files are uploaded there too, and only work there. */
  route: string;
  label?: string;
  placeholder: string;
  sendLabel?: string;
  /** Above the text box. */
  top?: ReactNode;
  /** Another text box than the plain one. */
  field?: (props: ComposerFieldProps) => ReactNode;
  drafts?: ChatDrafts;
  /** Beside the Attach button. */
  hint?: string;
  /** For a chat with a fixed height: less room for the form, more for the messages. */
  compact?: boolean;
  className?: string;
  send: (input: { text: string; files: string[] }) => Promise<M>;
  onSent: (message: M) => void;
}

/** Text, files and a send button. What is typed stays until it was really sent. */
export function ComposerForm<M>({
  route,
  label = 'Message',
  placeholder,
  sendLabel = 'Send',
  top,
  field,
  drafts,
  hint = `Up to ${CHAT_MAX_FILES} images or PDFs`,
  compact,
  className,
  send,
  onSent,
}: ComposerFormProps<M>) {
  const inputId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => drafts?.get(route)?.text ?? '');
  const [files, setFiles] = useState<UploadedChatFile[]>(() => drafts?.get(route)?.files ?? []);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = uploading || sending;
  const empty = !text.trim() && files.length === 0;

  useEffect(() => {
    if (text || files.length > 0) drafts?.set(route, { text, files });
    else drafts?.delete(route);
  }, [drafts, route, text, files]);

  async function addFiles(picked: File[]) {
    const room = CHAT_MAX_FILES - files.length;
    let problem = picked.length > room ? `Attach up to ${CHAT_MAX_FILES} files.` : null;
    setUploading(true);
    for (const file of picked.slice(0, room)) {
      const reason = chatFileProblem(file);
      if (reason) {
        problem = reason;
        continue;
      }
      try {
        const uploaded = await uploadChatFile(route, file);
        setFiles((current) => [...current, uploaded]);
      } catch (err) {
        problem = err instanceof Error ? err.message : `Could not upload ${file.name}.`;
      }
    }
    setError(problem);
    setUploading(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || empty) return;
    setSending(true);
    setError(null);
    // Gone from the saved drafts at once: whoever opens the chat again must not send it twice.
    drafts?.delete(route);
    try {
      const message = await send({ text: text.trim(), files: files.map((file) => file.token) });
      setText('');
      setFiles([]);
      onSent(message);
    } catch (err) {
      drafts?.set(route, { text, files });
      setError(err instanceof Error ? err.message : 'Could not send the message.');
    } finally {
      setSending(false);
    }
  }

  const fieldProps: ComposerFieldProps = {
    id: inputId,
    value: text,
    maxLength: CHAT_TEXT_MAX_LENGTH,
    placeholder,
    sending,
    onChange: setText,
  };

  return (
    <form onSubmit={submit} className={cn('space-y-2', className)}>
      {top}
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      {field ? (
        field(fieldProps)
      ) : (
        <textarea
          id={inputId}
          rows={compact ? 2 : 3}
          value={text}
          maxLength={CHAT_TEXT_MAX_LENGTH}
          placeholder={placeholder}
          disabled={sending}
          onChange={(event) => setText(event.target.value)}
          className={cn(
            'border-border bg-background block w-full resize-y rounded-lg border px-3 py-2 text-sm',
            compact && 'max-h-40'
          )}
        />
      )}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {files.map(({ token, file }) => (
            <li
              key={token}
              className="border-border bg-surface-muted flex max-w-full items-center gap-2 rounded-lg border px-2 py-1 text-xs"
            >
              <span className="min-w-0 truncate">{file.name}</span>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                disabled={sending}
                onClick={() =>
                  setFiles((current) => current.filter((item) => item.token !== token))
                }
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept={CHAT_FILE_TYPES.join(',')}
          onChange={(event) => {
            const picked = [...(event.target.files ?? [])];
            event.target.value = '';
            if (picked.length > 0) void addFiles(picked);
          }}
        />
        <Button
          variant="secondary"
          size="sm"
          disabled={busy || files.length >= CHAT_MAX_FILES}
          onClick={() => fileInput.current?.click()}
        >
          <Paperclip className="size-3.5" />
          {uploading ? 'Uploading…' : 'Attach'}
        </Button>
        <span className={cn('text-muted-foreground text-xs', compact && 'hidden sm:inline')}>
          {hint}
        </span>
        <Button type="submit" size="sm" className="ml-auto" disabled={busy || empty}>
          {sending ? 'Sending…' : sendLabel}
        </Button>
      </div>
    </form>
  );
}
