'use client';

import { Paperclip, X } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/shared/components/ui/button';
import { CHAT_FILE_TYPES, CHAT_MAX_FILES, CHAT_TEXT_MAX_LENGTH } from '../../config/client-chat';
import { chatFileProblem, sendChat, uploadChatFile } from '../../lib/client-chat.client';
import type { ChatMessage, UploadedChatFile } from '../../types/client-chat';

export type ChatAbout = { postGroup?: string; requestId?: string };

interface ChatComposerProps {
  route: string;
  placeholder: string;
  /** What the next message is about, when the chat was opened from a post or a request. */
  about?: ChatAbout;
  onSent: (message: ChatMessage) => void;
}

export function ChatComposer({ route, placeholder, about, onSent }: ChatComposerProps) {
  const inputId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<UploadedChatFile[]>([]);
  const [topic, setTopic] = useState<ChatAbout | undefined>(about);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = uploading || sending;
  const hasTopic = Boolean(topic?.postGroup || topic?.requestId);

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
    if (busy || (!text.trim() && files.length === 0)) return;
    setSending(true);
    setError(null);
    try {
      const message = await sendChat(route, {
        text: text.trim(),
        files: files.map((file) => file.token),
        ...topic,
      });
      setText('');
      setFiles([]);
      setTopic(undefined);
      onSent(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the message.');
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} className="border-border space-y-2 border-t pt-3">
      {hasTopic && (
        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          {topic?.postGroup ? 'About a post' : 'About a request'}
          <button
            type="button"
            className="text-primary font-medium"
            onClick={() => setTopic(undefined)}
          >
            Remove
          </button>
        </p>
      )}
      <label htmlFor={inputId} className="sr-only">
        Message
      </label>
      <textarea
        id={inputId}
        rows={3}
        value={text}
        maxLength={CHAT_TEXT_MAX_LENGTH}
        placeholder={placeholder}
        disabled={sending}
        onChange={(event) => setText(event.target.value)}
        className="border-border bg-background block w-full resize-y rounded-lg border px-3 py-2 text-sm"
      />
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
                onClick={() => setFiles((current) => current.filter((item) => item.token !== token))}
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
        <span className="text-muted-foreground text-xs">Up to {CHAT_MAX_FILES} images or PDFs</span>
        <Button
          type="submit"
          size="sm"
          className="ml-auto"
          disabled={busy || (!text.trim() && files.length === 0)}
        >
          {sending ? 'Sending…' : 'Send'}
        </Button>
      </div>
    </form>
  );
}
