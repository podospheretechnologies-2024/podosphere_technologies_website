import { Lock } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { formatTime } from '../../lib/inbox.client';
import { mentionParts } from '../../lib/team-chat.client';
import type { ChatMessage } from '../../types/client-chat';
import type { TeamMessage } from '../../types/team-chat';
import { ChatFiles } from '../client-chat/chat-files';
import { ChatAboutLine } from '../client-chat/chat-message-item';
import { LinkedText } from '../client-chat/linked-text';

function Bubble({
  name,
  createdAt,
  own,
  startsRun,
  note,
  children,
  after,
}: {
  name: string;
  createdAt: string;
  own: boolean;
  startsRun: boolean;
  note?: boolean;
  children: ReactNode;
  after?: ReactNode;
}) {
  return (
    <li
      className={cn(
        'flex flex-col gap-1',
        own ? 'items-end' : 'items-start',
        startsRun ? 'mt-3' : 'mt-1'
      )}
    >
      {note ? (
        <p
          className={cn(
            'text-warning flex items-center gap-1 text-[11px]',
            !startsRun && 'sr-only'
          )}
        >
          <Lock className="size-3" aria-hidden />
          <span className="font-semibold">Team note</span> · {name}
        </p>
      ) : (
        <p className={cn('text-[11px] font-medium', !startsRun && 'sr-only')}>{name}</p>
      )}
      <div
        className={cn(
          'max-w-[85%] space-y-1.5 rounded-xl px-3 py-2 text-sm sm:max-w-[75%]',
          note
            ? 'border border-amber-500/50 bg-amber-500/15'
            : own
              ? 'bg-primary/10'
              : 'bg-surface-muted'
        )}
      >
        {children}
        <p className="text-muted-foreground text-right text-[10px] leading-none tabular-nums">
          <time dateTime={createdAt}>{formatTime(createdAt)}</time>
        </p>
      </div>
      {after}
    </li>
  );
}

const TEXT = '[overflow-wrap:anywhere] whitespace-pre-wrap';

export function ClientMessageBubble({
  message,
  startsRun,
}: {
  message: ChatMessage;
  startsRun: boolean;
}) {
  return (
    <Bubble
      name={message.senderName}
      createdAt={message.createdAt}
      own={message.from === 'AGENCY'}
      startsRun={startsRun}
    >
      <ChatAboutLine about={message.about} />
      {message.text && (
        <p className={TEXT}>
          <LinkedText text={message.text} />
        </p>
      )}
      <ChatFiles files={message.files} />
    </Bubble>
  );
}

function MentionText({ message, meId }: { message: TeamMessage; meId?: string }) {
  return mentionParts(message.text, message.mentions).map(({ text, person }, index) =>
    person ? (
      <span
        key={index}
        className={cn(
          'rounded px-0.5 font-semibold',
          person.id === meId ? 'bg-amber-400 text-black' : 'bg-primary/20'
        )}
      >
        {text}
      </span>
    ) : (
      <LinkedText key={index} text={text} />
    )
  );
}

/** Asks once more: a removed message cannot come back. */
function RemoveMessage({ onRemove }: { onRemove: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await onRemove();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove the message.');
      setBusy(false);
    }
  }

  const link = 'hover:text-foreground font-medium underline underline-offset-2 disabled:opacity-60';
  return (
    <div className="text-muted-foreground flex flex-wrap justify-end gap-x-2 text-[11px]">
      {asking ? (
        <>
          <span>Remove this message?</span>
          <button type="button" disabled={busy} onClick={() => void remove()} className={link}>
            {busy ? 'Removing…' : 'Yes, remove'}
          </button>
          <button type="button" disabled={busy} onClick={() => setAsking(false)} className={link}>
            Keep
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setAsking(true)} className={link}>
          Remove
        </button>
      )}
      {error && (
        <span role="alert" className="text-danger">
          {error}
        </span>
      )}
    </div>
  );
}

/** A message in a team chat or, with `note`, a private note beside a client's chat. */
export function TeamMessageBubble({
  message,
  meId,
  startsRun,
  note,
  onRemove,
}: {
  message: TeamMessage;
  meId?: string;
  startsRun: boolean;
  note?: boolean;
  onRemove: (id: string) => Promise<void>;
}) {
  return (
    <Bubble
      name={message.sender.name}
      createdAt={message.createdAt}
      // In a client's chat the whole team stands on one side.
      own={note || message.sender.id === meId}
      startsRun={startsRun}
      note={note}
      after={
        message.canRemove &&
        !message.removed && <RemoveMessage onRemove={() => onRemove(message.id)} />
      }
    >
      {message.removed ? (
        <p className="text-muted-foreground italic">Message removed</p>
      ) : (
        <>
          {message.text && (
            <p className={TEXT}>
              <MentionText message={message} meId={meId} />
            </p>
          )}
          <ChatFiles files={message.files} />
        </>
      )}
    </Bubble>
  );
}
