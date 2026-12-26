'use client';

import { useSWRConfig } from 'swr';
import { PORTAL_CHAT_ROUTE, PORTAL_CHAT_UNREAD_ROUTE } from '../../lib/client-chat.client';
import { ChatThread } from '../client-chat/chat-thread';

export function PortalChatPanel({
  agencyName,
  canAct,
}: {
  agencyName: string;
  /** False when the agency set this tab to "View only": no message box. */
  canAct: boolean;
}) {
  const { mutate } = useSWRConfig();
  return (
    <>
      <div className="mb-6">
        <h2 className="text-foreground text-2xl font-bold">Chat</h2>
        <p className="text-muted-foreground mt-1">
          {canAct
            ? `Write to ${agencyName} and send images or PDFs.`
            : `Messages from ${agencyName}.`}
        </p>
      </div>
      <div className="border-border bg-surface rounded-xl border p-4">
        <ChatThread
          route={PORTAL_CHAT_ROUTE}
          side="CLIENT"
          canWrite={canAct}
          placeholder="Write a message…"
          emptyText={canAct ? 'No messages yet. Write the first one below.' : 'No messages yet.'}
          onChange={() => void mutate(PORTAL_CHAT_UNREAD_ROUTE)}
        />
      </div>
    </>
  );
}
