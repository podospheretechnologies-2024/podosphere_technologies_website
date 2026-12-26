import { AtSign } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/shared/lib/cn';
import { formatWhen } from '../../lib/inbox.client';
import {
  clientChatHref,
  peopleCount,
  rowId,
  rowTitle,
  teamChatHref,
} from '../../lib/team-chat.client';
import type { ChatListRow as Row } from '../../types/team-chat';
import { ChatPersonAvatar } from './chat-person-avatar';

export const chatRowElementId = (id: string) => `chat-row-${id}`;

function describe(row: Row): string {
  if (row.type === 'client') {
    return row.item.tab === 'off' ? 'Client · Chat tab is off' : 'Client';
  }
  return row.item.kind === 'GROUP' ? `Group · ${peopleCount(row.item.memberCount)}` : 'Teammate';
}

export function ChatListRow({ row, active, now }: { row: Row; active: boolean; now: Date }) {
  const { last, unread } = row.item;
  const title = rowTitle(row);
  const mentioned = row.type === 'client' ? row.noteMentions > 0 : row.item.mentioned;
  const fresh = unread > 0 || mentioned;

  return (
    <li className="border-border border-b">
      <Link
        id={chatRowElementId(rowId(row))}
        href={row.type === 'client' ? clientChatHref(row.item.clientId) : teamChatHref(row.item.id)}
        prefetch={false}
        scroll={false}
        aria-current={active ? 'true' : undefined}
        className={cn(
          'flex w-full items-start gap-3 px-3 py-3 transition',
          active ? 'bg-surface-muted' : 'hover:bg-surface-muted/60'
        )}
      >
        <ChatPersonAvatar
          id={row.type === 'client' ? row.item.clientId : row.item.id}
          name={title}
          kind={row.type === 'client' ? 'client' : row.item.kind === 'GROUP' ? 'group' : 'person'}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-sm',
                fresh ? 'font-semibold' : 'font-medium'
              )}
            >
              {title}
            </span>
            {last && (
              <span className="text-muted-foreground shrink-0 text-[11px] tabular-nums">
                {formatWhen(last.createdAt, now)}
              </span>
            )}
          </span>
          <span className="text-muted-foreground block truncate text-[11px]">{describe(row)}</span>
          <span className="mt-0.5 flex items-center gap-1.5">
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-[13px]',
                fresh ? 'text-foreground' : 'text-muted-foreground'
              )}
            >
              {last ? `${last.senderName}: ${last.text || 'Message removed'}` : 'No messages yet'}
            </span>
            {mentioned && (
              <span
                title={
                  row.type === 'client' ? 'You are mentioned in a team note' : 'You are mentioned'
                }
                className="text-warning flex size-5 shrink-0 items-center justify-center rounded-full bg-amber-500/15"
              >
                <AtSign className="size-3" aria-hidden />
                <span className="sr-only">You are mentioned</span>
              </span>
            )}
            {unread > 0 && (
              <span className="bg-primary text-primary-foreground shrink-0 rounded-full px-1.5 text-xs leading-5 font-medium">
                {unread > 99 ? '99+' : unread}
                <span className="sr-only"> unread</span>
              </span>
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}
