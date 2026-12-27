import { Sparkles } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { WEBSITE_PLATFORM } from '../../config/website-chat';
import { formatWhen, initials, kindName, platformName } from '../../lib/inbox.client';
import type { InboxThreadItem } from '../../types/inbox';
import { ChatAvatar } from './chat-avatar';
import { Chip } from './inbox-fields';

const LABELS_SHOWN = 2;

export function chatRowId(id: string): string {
  return `inbox-chat-${id}`;
}

export function ChatRow({
  thread,
  now,
  active,
  onSelect,
  ticked,
  onTick,
}: {
  thread: InboxThreadItem;
  now: Date;
  active: boolean;
  onSelect: () => void;
  ticked: boolean;
  /** Shows a tick box; undefined while nobody is selecting chats. */
  onTick?: () => void;
}) {
  const moreLabels = thread.labels.length - LABELS_SHOWN;
  const name = thread.contactName || `${platformName(thread.platform)} user`;
  const urgent = thread.aiPriority === 'high' || thread.aiPriority === 'urgent';

  return (
    <li className="border-border flex border-b">
      {onTick && (
        <label className="hover:bg-surface-muted/60 flex shrink-0 cursor-pointer items-center pr-1 pl-3">
          <input
            type="checkbox"
            aria-label={`Select ${name}`}
            checked={ticked}
            onChange={onTick}
            className="accent-primary size-5"
          />
        </label>
      )}
      <button
        id={chatRowId(thread.id)}
        type="button"
        onClick={onSelect}
        aria-current={active ? 'true' : undefined}
        className={cn(
          'flex min-w-0 flex-1 items-start gap-3 px-3 py-3 text-left transition',
          active ? 'bg-surface-muted' : 'hover:bg-surface-muted/60'
        )}
      >
        <ChatAvatar id={thread.id} name={thread.contactName} platform={thread.platform} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-sm',
                thread.unread ? 'font-semibold' : 'font-medium'
              )}
            >
              {name}
            </span>
            <span className="text-muted-foreground shrink-0 text-[11px] tabular-nums">
              {formatWhen(thread.lastMessageAt, now)}
            </span>
          </span>
          <span className="flex items-baseline gap-1 text-xs">
            <span className="min-w-0 truncate font-medium">{thread.clientName ?? 'No client'}</span>
            {thread.kind && (
              <span className="text-muted-foreground shrink-0">
                · {thread.platform === WEBSITE_PLATFORM ? 'Website chat' : kindName(thread.kind)}
              </span>
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-2">
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-[13px]',
                thread.unread ? 'text-foreground' : 'text-muted-foreground'
              )}
            >
              {thread.foundText ? (
                <>
                  <span className="text-[11px] font-semibold">Found:</span> {thread.foundText}
                </>
              ) : (
                <>
                  {thread.lastDirection === 'outbound' && 'You: '}
                  {thread.lastPreview || 'No text'}
                </>
              )}
            </span>
            {thread.assigneeName && (
              <span
                title={`Assigned to ${thread.assigneeName}`}
                className="bg-surface-muted text-muted-foreground border-border flex size-5 shrink-0 items-center justify-center rounded-full border text-[9px] font-semibold"
              >
                <span aria-hidden>{initials(thread.assigneeName)}</span>
                <span className="sr-only">Assigned to {thread.assigneeName}</span>
              </span>
            )}
            {thread.unread && (
              <span className="bg-primary size-2.5 shrink-0 rounded-full">
                <span className="sr-only">Unread</span>
              </span>
            )}
          </span>
          <span className="mt-1 flex flex-wrap gap-1 empty:hidden">
            {thread.overdue && <Chip tone="danger">Overdue</Chip>}
            {urgent && (
              <Chip tone="warning">{thread.aiPriority === 'urgent' ? 'Urgent' : 'Important'}</Chip>
            )}
            {thread.hiddenAt && <Chip>Hidden</Chip>}
            {thread.closedAt && <Chip>Deleted</Chip>}
            {thread.aiLabel && (
              <Chip title="Topic found by AI">
                <Sparkles className="size-2.5 shrink-0" aria-hidden />
                <span className="truncate capitalize">{thread.aiLabel}</span>
              </Chip>
            )}
            {thread.labels.slice(0, LABELS_SHOWN).map((label) => (
              <Chip key={label} title={label}>
                <span className="truncate">{label}</span>
              </Chip>
            ))}
            {moreLabels > 0 && <Chip>+{moreLabels}</Chip>}
          </span>
        </span>
      </button>
    </li>
  );
}
