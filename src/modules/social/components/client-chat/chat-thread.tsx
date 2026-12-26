'use client';

import { useEffect, useState } from 'react';
import { useChatPage, useMarkRead } from '../../hooks/use-client-chat';
import {
  loadOlderChat,
  withNewestPage,
  withOlderPage,
  withSentMessage,
} from '../../lib/client-chat.client';
import type { ChatPage, ChatSide } from '../../types/client-chat';
import { ChatComposer } from './chat-composer';
import { ChatLog } from './chat-log';
import { ChatMessageItem } from './chat-message-item';

interface ChatThreadProps {
  /** API of this one chat. Give the component this as its key, so chats never mix. */
  route: string;
  side: ChatSide;
  canWrite: boolean;
  placeholder: string;
  emptyText: string;
  /** After messages were read or sent, to refresh unread counts. */
  onChange?: () => void;
}

/** A chat between an agency and a client. The client portal shows exactly this. */
export function ChatThread({
  route,
  side,
  canWrite,
  placeholder,
  emptyText,
  onChange,
}: ChatThreadProps) {
  const { data, error, mutate } = useChatPage(route);
  const [shown, setShown] = useState<ChatPage | null>(null);

  useEffect(() => {
    if (data) setShown((current) => withNewestPage(current, data));
  }, [data]);

  const messages = shown?.messages ?? [];
  useMarkRead(route, messages.findLast((message) => message.from !== side)?.id, onChange);

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <ChatLog
        loaded={shown !== null}
        error={error}
        empty={messages.length === 0}
        emptyText={emptyText}
        hasMore={shown?.hasMore ?? false}
        newestId={messages.at(-1)?.id}
        loadOlder={async () => {
          const oldest = messages[0];
          if (!oldest) return;
          const page = await loadOlderChat(route, oldest.id);
          setShown((current) => (current ? withOlderPage(current, page) : page));
        }}
        className="h-[55vh] min-h-64"
      >
        <ul className="space-y-3 pr-1">
          {messages.map((message) => (
            <ChatMessageItem key={message.id} message={message} own={message.from === side} />
          ))}
        </ul>
      </ChatLog>
      {canWrite && (
        <ChatComposer
          route={route}
          placeholder={placeholder}
          onSent={(message) => {
            setShown((current) => withSentMessage(current, message));
            void mutate();
            onChange?.();
          }}
        />
      )}
    </div>
  );
}
