'use client';

import { Bot, Globe, Lock } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { cn } from '@/shared/lib/cn';
import type { InboxKind } from '../../config/inbox';
import { INBOX_AUTO_SENDER_NAME } from '../../config/inbox';
import { buildTimeline, dayLabel, formatTime, type TimelineItem } from '../../lib/inbox.client';
import type { InboxMessageItem, InboxNoteItem } from '../../types/inbox';
import { MessageMedia } from './message-media';

const NEAR_BOTTOM_PX = 80;

export function ChatTimeline({
  messages,
  notes,
}: {
  messages: InboxMessageItem[];
  notes: InboxNoteItem[];
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const items = useMemo(() => buildTimeline(messages, notes), [messages, notes]);
  const lastItem = items.at(-1);
  const lastIsOurs = lastItem?.type === 'message' && lastItem.message.direction === 'outbound';

  // Follow new messages, but leave a person who is reading older ones where they are.
  useEffect(() => {
    const element = scrollRef.current;
    if (element && (atBottomRef.current || lastIsOurs)) element.scrollTop = element.scrollHeight;
  }, [items.length, messages.length, lastItem?.id, lastIsOurs]);

  /** A picture gets its height only once it has loaded. */
  function stayAtBottom() {
    const element = scrollRef.current;
    if (element && atBottomRef.current) element.scrollTop = element.scrollHeight;
  }

  return (
    <div
      ref={scrollRef}
      role="log"
      aria-label="Messages"
      tabIndex={0}
      onLoadCapture={stayAtBottom}
      onLoadedMetadataCapture={stayAtBottom}
      onErrorCapture={() => requestAnimationFrame(stayAtBottom)}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        atBottomRef.current = scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM_PX;
      }}
      className="bg-background min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-6"
    >
      {items.length === 0 && (
        <p className="text-muted-foreground py-10 text-center text-sm">No messages in this chat.</p>
      )}
      {items.map((item) => (
        <TimelineRow key={item.id} item={item} />
      ))}
    </div>
  );
}

function TimelineRow({ item }: { item: TimelineItem }) {
  switch (item.type) {
    case 'day':
      return (
        <p className="my-3 flex justify-center">
          <span className="bg-surface text-muted-foreground rounded-lg px-3 py-1 text-[11px] font-medium shadow-sm">
            {dayLabel(item.at, new Date())}
          </span>
        </p>
      );
    case 'kind':
      return <KindTag kind={item.kind} />;
    case 'note':
      return <NoteBubble note={item.note} />;
    case 'message':
      return <MessageBubble message={item.message} startsRun={item.startsRun} />;
  }
}

function KindTag({ kind }: { kind: InboxKind }) {
  const Icon = kind === 'comment' ? Globe : Lock;
  return (
    <p className="text-muted-foreground mt-3 mb-1 flex items-center justify-center gap-1 text-[11px]">
      <Icon className="size-3" aria-hidden />
      {kind === 'comment' ? 'Public comment' : 'Private message'}
    </p>
  );
}

function senderLabel(message: InboxMessageItem): string {
  if (message.sentBy === 'client') return `${message.senderName ?? 'Client'} (client)`;
  return message.senderName ?? 'Your team';
}

function MessageBubble({ message, startsRun }: { message: InboxMessageItem; startsRun: boolean }) {
  const outbound = message.direction === 'outbound';
  const auto = message.sentBy === 'auto';

  return (
    <div
      className={cn(
        'flex',
        outbound ? 'justify-end' : 'justify-start',
        startsRun ? 'mt-2' : 'mt-0.5'
      )}
    >
      <div
        className={cn(
          'max-w-[min(85%,32rem)] rounded-xl px-3 py-1.5 text-sm leading-relaxed shadow-sm',
          !outbound && 'bg-surface border-border border',
          outbound && !auto && 'bg-primary text-primary-foreground',
          auto && 'border-primary/60 bg-primary/15 border border-dashed',
          startsRun && (outbound ? 'rounded-tr-none' : 'rounded-tl-none')
        )}
      >
        {!outbound && <span className="sr-only">They wrote: </span>}
        {outbound && startsRun && (
          <p className="flex items-center gap-1 text-[11px] font-semibold">
            {auto && <Bot className="size-3" aria-hidden />}
            {auto ? INBOX_AUTO_SENDER_NAME : senderLabel(message)}
          </p>
        )}
        <MessageMedia media={message.media} />
        {message.body && (
          <p
            className={cn(
              '[overflow-wrap:anywhere] whitespace-pre-wrap',
              message.hiddenAt && 'line-through opacity-60'
            )}
          >
            {message.body}
          </p>
        )}
        <p className="text-right text-[10px] tabular-nums opacity-80">
          {message.hiddenAt && 'Hidden or deleted · '}
          {formatTime(message.createdAt)}
        </p>
      </div>
    </div>
  );
}

function NoteBubble({ note }: { note: InboxNoteItem }) {
  return (
    <div className="mt-2 flex justify-end">
      <div className="max-w-[min(85%,32rem)] rounded-xl border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-sm leading-relaxed">
        <p className="text-warning flex flex-wrap items-center gap-x-1 text-[11px] font-semibold">
          <Lock className="size-3" aria-hidden />
          {note.authorName ?? 'Team'} · Note
          <span className="font-normal">Only your team sees this</span>
        </p>
        <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{note.body}</p>
        <p className="text-muted-foreground text-right text-[10px] tabular-nums">
          {formatTime(note.createdAt)}
        </p>
      </div>
    </div>
  );
}
