'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { SOCIAL_BASE_PATH } from '../../config/navigation';
import { useChatPage, useMarkRead } from '../../hooks/use-client-chat';
import { loadOlderChat, mergeEntries } from '../../lib/client-chat.client';
import {
  asRemoved,
  clientChatEntries,
  clientChatRoute,
  clientEntryRun,
  clientNotesRoute,
  isGone,
  olderCursor,
  removeTeamMessage,
  withNewestClientPage,
  withOlderClientPage,
  type ClientChatState,
} from '../../lib/team-chat.client';
import type { AgencyChatPageWithNotes } from '../../types/team-chat';
import type { ChatAbout } from '../client-chat/chat-composer';
import { ChatLog } from '../client-chat/chat-log';
import type { ChatDrafts } from '../client-chat/composer-form';
import { ChatGone, ChatHeader, LOG_CLASS } from './chat-frame';
import { ChatPersonAvatar } from './chat-person-avatar';
import { ClientComposer } from './client-composer';
import { ClientMessageBubble, TeamMessageBubble } from './thread-bubble';
import { ThreadTimeline } from './thread-timeline';

/** Why the client may not see or answer the chat, with the place to change it. */
function PortalNotice({ page }: { page: AgencyChatPageWithNotes }) {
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
    <p role="status" className="border-border bg-surface-muted border-b px-3 py-2 text-xs">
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

interface ClientChatViewProps {
  /** Give the component this as its key, so chats never mix. */
  clientId: string;
  meId?: string;
  about?: ChatAbout;
  drafts: ChatDrafts;
  /** After messages were read or sent, to refresh unread counts. */
  onChange: () => void;
}

/** One client's chat with the team's private notes between the messages. */
export function ClientChatView({ clientId, meId, about, drafts, onChange }: ClientChatViewProps) {
  const route = clientChatRoute(clientId);
  const notesRoute = clientNotesRoute(clientId);
  const { data, error, mutate } = useChatPage<AgencyChatPageWithNotes>(route);
  const page = data?.client.id === clientId ? data : undefined;
  const [shown, setShown] = useState<ClientChatState | null>(null);

  useEffect(() => {
    if (page) setShown((current) => withNewestClientPage(current, page));
  }, [page]);

  const entries = shown ? clientChatEntries(shown) : [];
  const newest = entries.at(-1);
  useMarkRead(route, shown?.messages.findLast(({ from }) => from === 'CLIENT')?.id, onChange);
  useMarkRead(
    notesRoute,
    meId && shown?.notes.findLast(({ sender, removed }) => sender.id !== meId && !removed)?.id,
    onChange
  );

  if (isGone(error)) return <ChatGone error={error} />;

  function changed() {
    void mutate();
    onChange();
  }

  return (
    <>
      <ChatHeader
        avatar={
          page && <ChatPersonAvatar id={clientId} name={page.client.name} kind="client" size="sm" />
        }
        title={page?.client.name ?? 'Chat'}
        subtitle="Client"
      />
      {page && <PortalNotice page={page} />}
      <ChatLog
        loaded={shown !== null}
        error={error}
        empty={entries.length === 0}
        emptyText="No messages yet."
        hasMore={shown?.hasMore ?? false}
        newestId={newest?.id}
        keepPlace={{
          newestIsOwn:
            newest?.type === 'note'
              ? newest.note.sender.id === meId
              : newest?.message.from === 'AGENCY',
        }}
        loadOlder={async () => {
          const before = shown && olderCursor(shown);
          if (!before) return;
          const older = await loadOlderChat<AgencyChatPageWithNotes>(route, before);
          setShown((current) => (current ? withOlderClientPage(current, older) : current));
        }}
        className={LOG_CLASS}
        statusClassName="px-3 py-1 sm:px-4"
      >
        <ThreadTimeline
          entries={entries}
          runOf={clientEntryRun}
          render={(entry, startsRun) =>
            entry.type === 'message' ? (
              <ClientMessageBubble message={entry.message} startsRun={startsRun} />
            ) : (
              <TeamMessageBubble
                note
                message={entry.note}
                meId={meId}
                startsRun={startsRun}
                onRemove={async (id) => {
                  await removeTeamMessage(notesRoute, id);
                  setShown(
                    (current) => current && { ...current, notes: asRemoved(current.notes, id) }
                  );
                  changed();
                }}
              />
            )
          }
        />
      </ChatLog>
      {page && (
        <ClientComposer
          client={page.client}
          notePeople={page.notePeople}
          about={about}
          drafts={drafts}
          onSent={(message) => {
            setShown(
              (current) =>
                current && { ...current, messages: mergeEntries(current.messages, [message]) }
            );
            changed();
          }}
          onNote={(note) => {
            setShown(
              (current) => current && { ...current, notes: mergeEntries(current.notes, [note]) }
            );
            changed();
          }}
        />
      )}
    </>
  );
}
