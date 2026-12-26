'use client';

import { Bookmark, SendHorizontal, Sparkles } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { INBOX_NOTE_MAX } from '../../config/inbox';
import { useNow, useSavedReplies } from '../../hooks/use-inbox';
import {
  appendText,
  defaultComposerMode,
  errorText,
  isLongForInstagram,
  LONG_FOR_INSTAGRAM,
  timeLeft,
  type ComposerMode,
} from '../../lib/inbox.client';
import type { InboxThreadDetail } from '../../types/inbox';
import { MenuButton, MenuItem } from './menu-button';

const REPLY_MAX = 8000;

const MODE_TEXT: Record<ComposerMode, { tab: string; send: string; placeholder: string }> = {
  comment: {
    tab: 'Reply publicly',
    send: 'Reply',
    placeholder: 'Write a public reply, everyone can see it',
  },
  dm: { tab: 'Send DM', send: 'Send DM', placeholder: 'Write a private message' },
  note: { tab: 'Note', send: 'Save note', placeholder: 'Write a note for your team' },
};

export function ChatComposer({
  chat,
  drafts,
  setDraft,
  onSend,
}: {
  chat: InboxThreadDetail;
  drafts: Record<string, string>;
  setDraft: (key: string, text: string) => void;
  onSend: (mode: ComposerMode, text: string) => Promise<void>;
}) {
  const now = useNow();
  const { data: savedReplies = [] } = useSavedReplies();
  const [picked, setPicked] = useState<ComposerMode | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const mode = picked ?? defaultComposerMode(chat.kind, chat.canReplyAs);
  const isNote = mode === 'note';
  // A note has its own draft, so internal text never ends up in a reply after a switch.
  const draftKey = `${chat.id}:${isNote ? 'note' : 'reply'}`;
  const text = drafts[draftKey] ?? '';
  const allowed = isNote || chat.canReplyAs.includes(mode);
  const canDm = chat.canReplyAs.includes('dm');
  const windowLeft = timeLeft(chat.dmWindowEndsAt, now);
  const modes: ComposerMode[] =
    chat.canReplyAs.includes('comment') || mode === 'comment'
      ? ['comment', 'dm', 'note']
      : ['dm', 'note'];

  function type(value: string) {
    // From here on the mode stays, even when a new message arrives while someone is typing.
    setPicked(mode);
    setDraft(draftKey, value);
  }

  function insert(value: string) {
    type(appendText(text, value));
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function send() {
    if (sending || !allowed || !text.trim()) return;
    setSending(true);
    setError(null);
    try {
      await onSend(mode, text.trim());
      setDraft(draftKey, '');
      // The next answer follows the person's last message again, public or private.
      setPicked(null);
    } catch (err) {
      setError(`${errorText(err, 'Could not send')} Your text is still here.`);
    } finally {
      setSending(false);
    }
  }

  return (
    <footer className={cn('border-border border-t px-3 py-2.5', isNote && 'bg-amber-500/10')}>
      <div className="mb-2 flex flex-wrap items-center gap-1">
        <div role="group" aria-label="What to write" className="flex flex-wrap gap-1">
          {modes.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option}
              disabled={option !== 'note' && !chat.canReplyAs.includes(option)}
              onClick={() => {
                setPicked(option);
                setError(null);
                inputRef.current?.focus();
              }}
              className={cn(
                'rounded-lg px-2.5 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
                mode === option
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-surface-muted hover:text-foreground'
              )}
            >
              {MODE_TEXT[option].tab}
            </button>
          ))}
        </div>
        {!isNote && savedReplies.length > 0 && (
          <MenuButton
            label="Saved replies"
            text="Saved"
            icon={<Bookmark className="size-3.5" aria-hidden />}
            align="left"
            side="top"
          >
            {savedReplies.map((reply) => (
              <MenuItem key={reply.id} onClick={() => insert(reply.body)}>
                {reply.title}
              </MenuItem>
            ))}
          </MenuButton>
        )}
        {!isNote && chat.aiDraft && (
          <button
            type="button"
            onClick={() => insert(chat.aiDraft ?? '')}
            className="text-muted-foreground hover:bg-surface-muted hover:text-foreground flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium"
          >
            <Sparkles className="size-3.5" aria-hidden />
            Use AI draft
          </button>
        )}
      </div>

      <p className="text-muted-foreground mb-2 text-xs empty:hidden">
        {isNote && 'Only your team sees notes. They are never sent.'}
        {(!canDm || mode === 'dm') && chat.dmBlockedReason && ` ${chat.dmBlockedReason}`}
        {mode === 'dm' && canDm && windowLeft && `${windowLeft} to answer by DM.`}
        {mode === 'dm' &&
          canDm &&
          !windowLeft &&
          !chat.dmBlockedReason &&
          chat.kind === 'comment' &&
          'You can send one private message to a person who commented.'}
      </p>
      {!isNote && !allowed && (
        <p className="text-warning mb-2 text-xs">
          This kind of answer is not possible right now. You can still leave a note.
        </p>
      )}
      {mode === 'dm' && chat.platform === 'instagram' && isLongForInstagram(text) && (
        <p className="text-warning mb-2 text-xs">{LONG_FOR_INSTAGRAM}</p>
      )}
      {error && (
        <p role="alert" className="text-danger bg-danger/10 mb-2 rounded-lg px-3 py-2 text-xs">
          {error}
        </p>
      )}

      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          ref={inputRef}
          value={text}
          rows={2}
          readOnly={sending}
          maxLength={isNote ? INBOX_NOTE_MAX : REPLY_MAX}
          aria-label={MODE_TEXT[mode].placeholder}
          placeholder={MODE_TEXT[mode].placeholder}
          onChange={(event) => type(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
          className="border-border bg-surface placeholder:text-muted-foreground focus:border-primary field-sizing-content max-h-36 min-h-14 min-w-0 flex-1 resize-none rounded-xl border px-3 py-2 text-sm"
        />
        <Button type="submit" disabled={sending || !allowed || !text.trim()}>
          <SendHorizontal className="hidden size-4 sm:block" aria-hidden />
          {sending ? 'Sending…' : MODE_TEXT[mode].send}
        </Button>
      </form>
      <p className="text-muted-foreground mt-1.5 hidden text-[11px] sm:block">
        Enter to send, Shift + Enter for a new line
      </p>
    </footer>
  );
}
