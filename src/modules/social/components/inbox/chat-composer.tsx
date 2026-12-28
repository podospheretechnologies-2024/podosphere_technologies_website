'use client';

import { Bookmark, SendHorizontal, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { INBOX_FILES_MAX, INBOX_NOTE_MAX } from '../../config/inbox';
import { WEBSITE_PLATFORM } from '../../config/website-chat';
import { useNow } from '../../hooks/use-inbox';
import { useInboxFiles } from '../../hooks/use-inbox-files';
import { useSavedReplies } from '../../hooks/use-inbox-tools';
import {
  appendText,
  defaultComposerMode,
  errorText,
  isLongForInstagram,
  LONG_FOR_INSTAGRAM,
  partlySentText,
  timeLeft,
  type ComposerMode,
} from '../../lib/inbox.client';
import { savedRepliesFor, type OwnedSavedReply } from '../../lib/inbox-tools.client';
import { fillSavedReply } from '../../lib/saved-reply-vars';
import { visitorLine } from '../../lib/website-chat.client';
import type { InboxReplyResult, InboxThreadDetail } from '../../types/inbox';
import { inboxTabHref } from './inbox-tabs';
import { MenuButton, MenuItem } from './menu-button';
import { AttachButton, ReplyFileChips } from './reply-files';

const REPLY_MAX = 8000;
const FILTER_SAVED_FROM = 9;

const MODE_TEXT: Record<ComposerMode, { tab: string; send: string; placeholder: string }> = {
  comment: {
    tab: 'Reply publicly',
    send: 'Reply',
    placeholder: 'Write a public reply, everyone can see it',
  },
  dm: { tab: 'Send DM', send: 'Send DM', placeholder: 'Write a private message' },
  note: { tab: 'Note', send: 'Save note', placeholder: 'Write a note for your team' },
};
const WEBSITE_TEXT = { tab: 'Reply', send: 'Send', placeholder: 'Write to the visitor' };

export function ChatComposer({
  chat,
  userName,
  drafts,
  setDraft,
  onSend,
}: {
  chat: InboxThreadDetail;
  userName: string | null;
  drafts: Record<string, string>;
  setDraft: (key: string, text: string) => void;
  /** Answers null for a note, which is saved and not sent. */
  onSend: (mode: ComposerMode, text: string, files: string[]) => Promise<InboxReplyResult | null>;
}) {
  const now = useNow();
  const saved = useSavedReplies();
  const [picked, setPicked] = useState<ComposerMode | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const tray = useInboxFiles(chat.id);

  const mode = picked ?? defaultComposerMode(chat.kind, chat.canReplyAs);
  const isNote = mode === 'note';
  const isWebsite = chat.platform === WEBSITE_PLATFORM;
  const textOf = (option: ComposerMode) =>
    isWebsite && option === 'dm' ? WEBSITE_TEXT : MODE_TEXT[option];
  // A note has its own draft, so internal text never ends up in a reply after a switch.
  const draftKey = `${chat.id}:${isNote ? 'note' : 'reply'}`;
  const text = drafts[draftKey] ?? '';
  const allowed = isNote || chat.canReplyAs.includes(mode);
  const canDm = chat.canReplyAs.includes('dm');
  // Files only go in a private message. In another mode they wait, and never go along unseen.
  const isDm = mode === 'dm' && !isWebsite;
  const files = isDm ? tray.files : [];
  const filesReady = files.every(({ status }) => status === 'ready');
  const filesBlocked = files.length > 0 && chat.filesBlockedReason;
  const canSend =
    !sending && allowed && filesReady && !filesBlocked && Boolean(text.trim() || files.length);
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

  function addFiles(picked: File[]) {
    setPicked(mode);
    tray.add(picked);
  }

  function insert(value: string) {
    type(appendText(text, value));
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function send() {
    if (!canSend) return;
    setSending(true);
    setError(null);
    try {
      const result = await onSend(
        mode,
        text.trim(),
        files.flatMap(({ token }) => token ?? [])
      );
      if (files.length > 0) tray.keepOnly(result?.unsent?.files ?? []);
      setDraft(draftKey, result?.unsent?.text ?? '');
      if (result?.unsent) {
        // Stay in this mode: what is left is still a private message.
        setPicked(mode);
        setError(partlySentText(result));
        return;
      }
      // The next answer follows the person's last message again, public or private.
      setPicked(null);
    } catch (err) {
      const kept = files.length > 0 ? 'Your text and files are' : 'Your text is';
      setError(`${errorText(err, 'Could not send')} ${kept} still here.`);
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
              {textOf(option).tab}
            </button>
          ))}
        </div>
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
        {!isNote && (
          <div className="ml-auto">
            <MenuButton
              label="Saved replies"
              text="Saved"
              icon={<Bookmark className="size-3.5" aria-hidden />}
              side="top"
            >
              <SavedReplyList
                replies={saved.data && savedRepliesFor(saved.data, chat.clientId)}
                failed={saved.error !== undefined}
                onPick={(body) =>
                  insert(
                    fillSavedReply(body, {
                      contactName: chat.contactName,
                      clientName: chat.clientName,
                      userName,
                    })
                  )
                }
              />
            </MenuButton>
          </div>
        )}
      </div>

      <p className="text-muted-foreground mb-2 text-xs empty:hidden">
        {isNote && 'Only your team sees notes. They are never sent.'}
        {mode === 'dm' && canDm && chat.website && visitorLine(chat.website, now)}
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
      {isDm && <ReplyFileChips tray={tray} sending={sending} />}
      {!isDm && tray.files.length > 0 && (
        <p className="text-muted-foreground mb-2 text-xs">
          Your files are not part of this. They stay under Send DM.
        </p>
      )}
      {filesBlocked && <p className="text-warning mb-2 text-xs">{filesBlocked}</p>}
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
        {isDm && (
          <AttachButton
            onPick={addFiles}
            disabled={sending || !allowed || tray.files.length >= INBOX_FILES_MAX}
            blockedReason={chat.filesBlockedReason}
          />
        )}
        <textarea
          ref={inputRef}
          value={text}
          rows={2}
          readOnly={sending}
          maxLength={isNote ? INBOX_NOTE_MAX : REPLY_MAX}
          aria-label={textOf(mode).placeholder}
          placeholder={textOf(mode).placeholder}
          onChange={(event) => type(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
          className="border-border bg-surface placeholder:text-muted-foreground focus:border-primary field-sizing-content max-h-36 min-h-14 min-w-0 flex-1 resize-none rounded-xl border px-3 py-2 text-sm"
        />
        <Button type="submit" disabled={!canSend}>
          <SendHorizontal className="hidden size-4 sm:block" aria-hidden />
          {sending ? 'Sending…' : textOf(mode).send}
        </Button>
      </form>
      <p className="text-muted-foreground mt-1.5 hidden text-[11px] sm:block">
        Enter to send, Shift + Enter for a new line
      </p>
    </footer>
  );
}

/** What stands in the "Saved" menu. It is mounted when the menu opens, so the filter starts empty. */
function SavedReplyList({
  replies,
  failed,
  onPick,
}: {
  replies: OwnedSavedReply[] | undefined;
  failed: boolean;
  onPick: (body: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();
  const matches = (replies ?? []).filter((reply) =>
    `${reply.title}\n${reply.body}`.toLowerCase().includes(query)
  );
  const manage = (text: string) => (
    <Link
      href={inboxTabHref('saved-replies')}
      className="text-foreground hover:bg-surface-muted block rounded-lg px-3 py-2 text-sm underline"
    >
      {text}
    </Link>
  );

  if (!replies) {
    return (
      <p role="status" className="text-muted-foreground px-3 py-2 text-sm">
        {failed ? 'Could not load the saved replies.' : 'Loading…'}
      </p>
    );
  }
  if (replies.length === 0) {
    return (
      <>
        <p className="text-muted-foreground px-3 pt-2 text-sm">No saved replies yet.</p>
        {manage('Add one')}
      </>
    );
  }
  return (
    <>
      {replies.length >= FILTER_SAVED_FROM && (
        // A click in the menu closes it, so the filter keeps its clicks to itself.
        <div onClick={(event) => event.stopPropagation()} className="p-1">
          <input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Find a saved reply"
            aria-label="Find a saved reply"
            className="border-border placeholder:text-muted-foreground focus:border-primary h-9 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none"
          />
        </div>
      )}
      {matches.map((reply) => (
        <MenuItem key={reply.id} onClick={() => onPick(reply.body)}>
          {reply.title}
        </MenuItem>
      ))}
      {matches.length === 0 && (
        <p role="status" className="text-muted-foreground px-3 py-2 text-sm">
          No saved reply matches.
        </p>
      )}
      <div className="border-border mt-1 border-t pt-1">{manage('Manage saved replies')}</div>
    </>
  );
}
