import { cn } from '@/shared/lib/cn';
import type { ChatMessage } from '../../types/client-chat';
import { ChatFiles } from './chat-files';
import { LinkedText } from './linked-text';

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Which post or request a message is about. */
export function ChatAboutLine({ about }: { about: ChatMessage['about'] }) {
  if (!about) return null;
  return (
    <p className="border-border text-muted-foreground border-l-2 pl-2 text-xs break-words">
      {about.kind === 'post' ? 'About a post: ' : 'About a request: '}
      {about.label}
    </p>
  );
}

export function ChatMessageItem({ message, own }: { message: ChatMessage; own: boolean }) {
  return (
    <li className={cn('flex flex-col gap-1', own ? 'items-end' : 'items-start')}>
      <p className="text-muted-foreground text-[11px]">
        <span className="text-foreground font-medium">{message.senderName}</span>
        {' · '}
        <time dateTime={message.createdAt}>{formatWhen(message.createdAt)}</time>
      </p>
      <div
        className={cn(
          'max-w-[85%] space-y-2 rounded-xl px-3 py-2 text-sm sm:max-w-[75%]',
          own ? 'bg-primary/10' : 'bg-surface-muted'
        )}
      >
        <ChatAboutLine about={message.about} />
        {message.text && (
          <p className="break-words whitespace-pre-wrap">
            <LinkedText text={message.text} />
          </p>
        )}
        <ChatFiles files={message.files} />
      </div>
    </li>
  );
}
