'use client';

import { useState } from 'react';
import { sendChat } from '../../lib/client-chat.client';
import type { ChatMessage } from '../../types/client-chat';
import { ComposerForm, type ChatDrafts } from './composer-form';

export type ChatAbout = { postGroup?: string; requestId?: string };

interface ChatComposerProps {
  route: string;
  placeholder: string;
  sendLabel?: string;
  /** What the next message is about, when the chat was opened from a post or a request. */
  about?: ChatAbout;
  drafts?: ChatDrafts;
  compact?: boolean;
  className?: string;
  onSent: (message: ChatMessage) => void;
}

/** Writes to the other side of a client chat. */
export function ChatComposer({
  route,
  placeholder,
  sendLabel,
  about,
  drafts,
  compact,
  className = 'border-border border-t pt-3',
  onSent,
}: ChatComposerProps) {
  const [topic, setTopic] = useState<ChatAbout | undefined>(about);

  return (
    <ComposerForm
      route={route}
      placeholder={placeholder}
      sendLabel={sendLabel}
      drafts={drafts}
      compact={compact}
      className={className}
      top={
        (topic?.postGroup || topic?.requestId) && (
          <p className="text-muted-foreground flex items-center gap-2 text-xs">
            {topic.postGroup ? 'About a post' : 'About a request'}
            <button
              type="button"
              className="text-primary font-medium"
              onClick={() => setTopic(undefined)}
            >
              Remove
            </button>
          </p>
        )
      }
      send={(input) => sendChat(route, { ...input, ...topic })}
      onSent={(message) => {
        setTopic(undefined);
        onSent(message);
      }}
    />
  );
}
