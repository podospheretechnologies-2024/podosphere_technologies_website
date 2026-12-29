'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import {
  CHAT_FILE_TYPES,
  CHAT_IMAGE_TYPES,
  CHAT_MAX_FILES,
  CHAT_TEXT_MAX_LENGTH,
} from '../../config/client-chat';
import { useFileDrop } from '../../hooks/use-file-drop';
import { chatFileProblem, uploadChatFile } from '../../lib/client-chat.client';
import type { UploadedChatFile } from '../../types/client-chat';
import { AttachMenu } from '../upload/attach-menu';
import { DropOverlay } from '../upload/drop-overlay';
import { UploadTray } from '../upload/upload-tray';

/** Unsent texts by chat, kept while the page is open. */
export type ChatDrafts = Map<string, string>;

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

/**
 * Text, files and a send button. What is typed stays until it was really sent. Files open the
 * upload tray, where the text goes along as their caption.
 */
export function ComposerForm<M>({
  route,
  label = 'Message',
  placeholder,
  sendLabel = 'Send',
  top,
  field,
  drafts,
  hint = `Up to ${CHAT_MAX_FILES} pictures or PDFs, also dropped or pasted`,
  compact,
  className,
  send,
  onSent,
}: ComposerFormProps<M>) {
  const inputId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState(() => drafts?.get(route) ?? '');
  /** The files the tray was opened with. */
  const [picked, setPicked] = useState<File[] | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const empty = !text.trim();
  const dropping = useFileDrop({ area: form, enabled: !sending && !picked, onFiles: setPicked });

  useEffect(() => {
    if (text) drafts?.set(route, text);
    else drafts?.delete(route);
  }, [drafts, route, text]);

  async function deliver(files: UploadedChatFile[]) {
    setSending(true);
    setError(null);
    // Gone from the saved drafts at once: whoever opens the chat again must not send it twice.
    drafts?.delete(route);
    try {
      const message = await send({ text: text.trim(), files: files.map((file) => file.token) });
      setText('');
      onSent(message);
    } catch (err) {
      if (text) drafts?.set(route, text);
      throw err instanceof Error ? err : new Error('Could not send the message.');
    } finally {
      setSending(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending || empty) return;
    await deliver([]).catch((err: Error) => setError(err.message));
  }

  const fieldProps = (id: string, hintText: string): ComposerFieldProps => ({
    id,
    value: text,
    maxLength: CHAT_TEXT_MAX_LENGTH,
    placeholder: hintText,
    sending,
    onChange: setText,
  });

  return (
    <>
      <form ref={form} onSubmit={submit} className={cn('space-y-2', className)}>
        {top}
        <label htmlFor={inputId} className="sr-only">
          {label}
        </label>
        {field ? (
          field(fieldProps(inputId, placeholder))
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
        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <AttachMenu
            disabled={sending}
            choices={[
              {
                kind: 'media',
                label: 'Photos',
                accept: CHAT_IMAGE_TYPES.join(','),
                onFiles: setPicked,
              },
              {
                kind: 'document',
                label: 'Document (PDF)',
                accept: 'application/pdf,.pdf',
                onFiles: setPicked,
              },
            ]}
          />
          <span className={cn('text-muted-foreground text-xs', compact && 'hidden sm:inline')}>
            {hint}
          </span>
          <Button type="submit" size="sm" className="ml-auto" disabled={sending || empty}>
            {sending ? 'Sending…' : sendLabel}
          </Button>
        </div>
      </form>
      <DropOverlay shown={dropping} />
      {picked && (
        <UploadTray<UploadedChatFile>
          title={label === 'Message' ? 'Send files' : `${label}: files`}
          initialFiles={picked}
          accept={CHAT_FILE_TYPES.join(',')}
          max={CHAT_MAX_FILES}
          problem={chatFileProblem}
          upload={(file, options) => uploadChatFile(route, file, options)}
          sendLabel={() => sendLabel}
          caption={{
            value: text,
            onChange: setText,
            maxLength: CHAT_TEXT_MAX_LENGTH,
            field: field && ((id) => field(fieldProps(id, 'Add a caption'))),
          }}
          onSend={deliver}
          onClose={() => setPicked(null)}
        />
      )}
    </>
  );
}
