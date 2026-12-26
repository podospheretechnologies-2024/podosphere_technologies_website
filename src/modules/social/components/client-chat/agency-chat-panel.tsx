'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/shared/lib/cn';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useAgencyChatList, useChatPage } from '../../hooks/use-client-chat';
import { AGENCY_CHAT_ROUTE } from '../../lib/client-chat.client';
import type { AgencyChatListItem, AgencyChatPage } from '../../types/client-chat';
import { ChatThread } from './chat-thread';

const PAGE = `${SOCIAL_BASE_PATH}/client-chat`;

interface AgencyChatPanelProps {
  clientId?: string;
  postGroup?: string;
  requestId?: string;
}

function ChatRow({ row, active }: { row: AgencyChatListItem; active: boolean }) {
  const last = row.last;
  return (
    <li>
      <Link
        href={`${PAGE}?chat=${encodeURIComponent(row.clientId)}`}
        prefetch={false}
        scroll={false}
        aria-current={active ? 'true' : undefined}
        className={cn(
          'hover:bg-surface-muted block rounded-xl px-3 py-2',
          active && 'bg-surface-muted'
        )}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium">{row.clientName}</span>
          {row.unread > 0 && (
            <span className="bg-primary text-primary-foreground shrink-0 rounded-full px-1.5 text-xs font-medium">
              {row.unread}
              <span className="sr-only"> unread</span>
            </span>
          )}
        </span>
        <span className="text-muted-foreground block truncate text-xs">
          {last ? `${last.senderName}: ${last.text}` : 'No messages yet'}
        </span>
        <span className="text-muted-foreground mt-0.5 block text-[11px]">
          {[
            last && new Date(last.createdAt).toLocaleDateString(),
            row.tab === 'off' && 'Chat tab is off',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </Link>
    </li>
  );
}

/** Why the client may not see or answer the chat, with the place to change it. */
function PortalNotice({ page }: { page: AgencyChatPage }) {
  const { client, canManagePortal } = page;
  const [text, link, href] =
    client.tab === 'off'
      ? [
          `The Chat tab is off in ${client.name}'s portal, so they cannot see this chat.`,
          'Turn it on',
          `${SOCIAL_BASE_PATH}/clients/${client.id}/portal`,
        ]
      : client.logins === 0
        ? [
            `${client.name} has no active portal login yet, so nobody can read this chat.`,
            'Add a login in Clients',
            `${SOCIAL_BASE_PATH}/clients`,
          ]
        : client.tab === 'view'
          ? [
              `${client.name} can read this chat but not reply.`,
              'Allow replies',
              `${SOCIAL_BASE_PATH}/clients/${client.id}/portal`,
            ]
          : [];
  if (!text) return null;
  return (
    <p role="status" className="border-border bg-surface-muted rounded-lg border px-3 py-2 text-sm">
      {text}{' '}
      {canManagePortal && href ? (
        <Link href={href} className="text-primary font-medium underline underline-offset-2">
          {link}
        </Link>
      ) : (
        'Ask an admin to change it.'
      )}
    </p>
  );
}

export function AgencyChatPanel({ clientId, postGroup, requestId }: AgencyChatPanelProps) {
  const { data: rows, error, mutate } = useAgencyChatList();
  // With one client in scope there is nothing to pick.
  const openId = clientId ?? (rows?.length === 1 ? rows[0]!.clientId : undefined);
  const route = openId ? `${AGENCY_CHAT_ROUTE}/${encodeURIComponent(openId)}` : null;
  const { data: page } = useChatPage<AgencyChatPage>(route);

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <div
        className={cn(
          'border-border max-h-[75vh] overflow-y-auto rounded-2xl border p-2',
          // On a phone the open chat takes the place of the list.
          openId && 'hidden lg:block'
        )}
      >
        {rows ? (
          <ul className="space-y-1">
            {rows.map((row) => (
              <ChatRow key={row.clientId} row={row} active={row.clientId === openId} />
            ))}
            {rows.length === 0 && (
              <li className="text-muted-foreground p-3 text-sm">No clients to chat with yet.</li>
            )}
          </ul>
        ) : (
          <p className="text-muted-foreground p-3 text-sm">
            {error instanceof Error ? error.message : 'Loading clients…'}
          </p>
        )}
      </div>

      <div className="border-border min-h-80 space-y-3 rounded-2xl border p-4">
        {route && openId ? (
          <>
            <div className="flex items-center gap-2">
              {clientId && (rows?.length ?? 0) !== 1 && (
                <Link
                  href={PAGE}
                  aria-label="All chats"
                  className="hover:bg-surface-muted rounded-lg p-1.5 lg:hidden"
                >
                  <ArrowLeft className="size-4" />
                </Link>
              )}
              <h2 className="truncate text-base font-semibold">{page?.client.name ?? 'Chat'}</h2>
            </div>
            {page && <PortalNotice page={page} />}
            <ChatThread
              key={`${route}:${postGroup ?? ''}:${requestId ?? ''}`}
              route={route}
              side="AGENCY"
              canWrite={Boolean(page) && page?.client.tab !== 'off'}
              placeholder={`Write to ${page?.client.name ?? 'the client'}…`}
              emptyText="No messages yet."
              about={{ postGroup, requestId }}
              onChange={() => void mutate()}
            />
          </>
        ) : (
          <p className="text-muted-foreground text-sm">Select a client to open the chat.</p>
        )}
      </div>
    </div>
  );
}
