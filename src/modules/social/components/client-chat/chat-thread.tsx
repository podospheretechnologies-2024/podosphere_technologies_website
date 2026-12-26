'use client';

import { useEffect, useRef, useState } from 'react';
import { useChatPage } from '../../hooks/use-client-chat';
import {
  loadOlderChat,
  markChatRead,
  withNewestPage,
  withOlderPage,
  withSentMessage,
} from '../../lib/client-chat.client';
import type { ChatPage, ChatSide } from '../../types/client-chat';
import { ChatComposer, type ChatAbout } from './chat-composer';
import { ChatMessageItem } from './chat-message-item';

interface ChatThreadProps {
  /** API of this one chat. Give the component this as its key, so chats never mix. */
  route: string;
  side: ChatSide;
  canWrite: boolean;
  placeholder: string;
  emptyText: string;
  about?: ChatAbout;
  /** After messages were read or sent, to refresh unread counts. */
  onChange?: () => void;
}

export function ChatThread({
  route,
  side,
  canWrite,
  placeholder,
  emptyText,
  about,
  onChange,
}: ChatThreadProps) {
  const { data, error, mutate } = useChatPage(route);
  const [shown, setShown] = useState<ChatPage | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const readUpTo = useRef<string | null>(null);
  const changed = useRef(onChange);

  useEffect(() => {
    changed.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (data) setShown((current) => withNewestPage(current, data));
  }, [data]);

  const messages = shown?.messages ?? [];
  const newestId = messages.at(-1)?.id;
  const newestFromOther = messages.findLast((message) => message.from !== side)?.id;

  // Follow new messages; older pages keep the place of the reader.
  useEffect(() => {
    const list = listRef.current;
    if (list && newestId) list.scrollTop = list.scrollHeight;
  }, [newestId]);

  // Only a message that is really on screen counts as read.
  useEffect(() => {
    if (!newestFromOther) return;
    function markSeen() {
      const id = newestFromOther;
      if (!id || document.visibilityState !== 'visible' || readUpTo.current === id) return;
      readUpTo.current = id;
      markChatRead(route, id)
        .then(() => changed.current?.())
        .catch(() => {
          readUpTo.current = null;
        });
    }
    markSeen();
    document.addEventListener('visibilitychange', markSeen);
    return () => document.removeEventListener('visibilitychange', markSeen);
  }, [newestFromOther, route]);

  async function loadOlder() {
    const oldest = messages[0];
    if (!oldest) return;
    setLoadingOlder(true);
    setActionError(null);
    const list = listRef.current;
    const fromBottom = list ? list.scrollHeight - list.scrollTop : 0;
    try {
      const page = await loadOlderChat(route, oldest.id);
      setShown((current) => (current ? withOlderPage(current, page) : page));
      requestAnimationFrame(() => {
        if (list) list.scrollTop = list.scrollHeight - fromBottom;
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div
        ref={listRef}
        role="log"
        aria-label="Messages"
        tabIndex={0}
        className="h-[55vh] min-h-64 overflow-y-auto"
      >
        {!shown ? (
          <p className="text-muted-foreground text-sm">
            {error
              ? error instanceof Error
                ? error.message
                : 'Could not load the chat.'
              : 'Loading messages…'}
          </p>
        ) : messages.length === 0 ? (
          <p className="text-muted-foreground text-sm">{emptyText}</p>
        ) : (
          <>
            {shown.hasMore && (
              <button
                type="button"
                disabled={loadingOlder}
                onClick={() => void loadOlder()}
                className="text-primary w-full rounded-lg py-2 text-sm font-medium disabled:opacity-60"
              >
                {loadingOlder ? 'Loading…' : 'Load older messages'}
              </button>
            )}
            <ul className="space-y-3 pr-1">
              {messages.map((message) => (
                <ChatMessageItem key={message.id} message={message} own={message.from === side} />
              ))}
            </ul>
          </>
        )}
      </div>
      {shown && error && (
        <p role="status" className="text-muted-foreground text-xs">
          New messages could not be loaded. Trying again.
        </p>
      )}
      {actionError && (
        <p role="alert" className="text-danger text-sm">
          {actionError}
        </p>
      )}
      {canWrite && (
        <ChatComposer
          route={route}
          placeholder={placeholder}
          about={about}
          onSent={(message) => {
            setShown((current) => withSentMessage(current, message));
            void mutate();
            changed.current?.();
          }}
        />
      )}
    </div>
  );
}
