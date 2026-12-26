import { FileText } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { formatFileSize } from '../../lib/media.client';
import { isSafeFileUrl } from '../../lib/safe-url';
import type { ChatFile, ChatMessage } from '../../types/client-chat';
import { LinkedText } from './linked-text';

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ChatFileLink({ file }: { file: ChatFile }) {
  if (!isSafeFileUrl(file.url)) return null;
  return (
    <a
      href={file.url}
      target="_blank"
      rel="noopener noreferrer"
      className="border-border bg-surface text-foreground hover:bg-surface-muted block max-w-full overflow-hidden rounded-lg border"
    >
      {file.mimeType.startsWith('image/') ? (
        // eslint-disable-next-line @next/next/no-img-element -- uploaded file
        <img src={file.url} alt={file.name} className="max-h-48 max-w-full object-contain" />
      ) : (
        <span className="flex items-center gap-2 px-3 py-2 text-xs">
          <FileText aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted-foreground shrink-0">{formatFileSize(file.size)}</span>
        </span>
      )}
    </a>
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
        {message.about && (
          <p className="border-border text-muted-foreground border-l-2 pl-2 text-xs break-words">
            {message.about.kind === 'post' ? 'About a post: ' : 'About a request: '}
            {message.about.label}
          </p>
        )}
        {message.text && (
          <p className="break-words whitespace-pre-wrap">
            <LinkedText text={message.text} />
          </p>
        )}
        {message.files.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {message.files.map((file) => (
              <ChatFileLink key={file.url} file={file} />
            ))}
          </div>
        )}
      </div>
    </li>
  );
}
