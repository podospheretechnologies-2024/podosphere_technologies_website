'use client';

import { MessagesSquare } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useSWRConfig } from 'swr';
import { cn } from '@/shared/lib/cn';
import { useAgencyChatList } from '../../hooks/use-client-chat';
import { useTeamChatOverview } from '../../hooks/use-team-chat';
import { errorText } from '../../lib/inbox.client';
import {
  CHAT_PAGE,
  createTeamChat,
  TEAM_CHAT_UNREAD_ROUTE,
  teamChatHref,
  type NewTeamChat,
} from '../../lib/team-chat.client';
import type { ChatDrafts } from '../client-chat/composer-form';
import { ErrorLine } from '../inbox/inbox-fields';
import { ChatListPane } from './chat-list-pane';
import { chatRowElementId } from './chat-list-row';
import { ClientChatView } from './client-chat-view';
import { NewChatDialog } from './new-chat-dialog';
import { TeamChatView } from './team-chat-view';

interface ChatPanelProps {
  clientId?: string;
  teamChatId?: string;
  postGroup?: string;
  requestId?: string;
}

/** All chats of the agency: with clients, with teammates and in groups. */
export function ChatPanel({ clientId, teamChatId, postGroup, requestId }: ChatPanelProps) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const clients = useAgencyChatList();
  const overview = useTeamChatOverview();
  const [drafts] = useState<ChatDrafts>(() => new Map());
  const [creating, setCreating] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const openRowId = clientId ? `client-${clientId}` : teamChatId && `team-${teamChatId}`;
  const meId = overview.data?.me.id;
  const listRef = useRef<HTMLElement>(null);
  const chatRef = useRef<HTMLElement>(null);
  const cameFrom = useRef<string | undefined>(undefined);

  // On a phone the list and the chat replace each other, so the focus moves along.
  useEffect(() => {
    if (openRowId) {
      cameFrom.current = openRowId;
      if (listRef.current?.offsetParent === null) chatRef.current?.focus();
    } else if (cameFrom.current) {
      document.getElementById(chatRowElementId(cameFrom.current))?.focus();
      cameFrom.current = undefined;
    }
  }, [openRowId]);

  function refresh() {
    void clients.mutate();
    void overview.mutate();
    void mutate(TEAM_CHAT_UNREAD_ROUTE);
  }

  async function start(input: NewTeamChat) {
    const { id } = await createTeamChat(input);
    setCreating(false);
    setStartError(null);
    refresh();
    router.push(teamChatHref(id), { scroll: false });
  }

  const errors = [
    clients.error && !clients.data && errorText(clients.error, 'Could not load the client chats.'),
    overview.error && !overview.data && errorText(overview.error, 'Could not load the team chats.'),
  ].filter((error): error is string => Boolean(error));

  return (
    <div className="space-y-3">
      {startError && <ErrorLine>{startError}</ErrorLine>}
      <div className="border-border bg-surface grid h-[calc(100dvh-13rem)] min-h-[36rem] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-2xl border shadow-sm lg:grid-cols-[20rem_minmax(0,1fr)]">
        <section
          ref={listRef}
          aria-label="Chat list"
          className={cn(
            'border-border min-h-0 min-w-0 flex-col lg:flex lg:border-r',
            // On a phone the open chat takes the place of the list.
            openRowId ? 'hidden' : 'flex'
          )}
        >
          <ChatListPane
            clients={clients.data}
            overview={overview.data}
            errors={[...new Set(errors)]}
            openRowId={openRowId}
            onNew={() => setCreating(true)}
            onMessagePerson={(userId) =>
              void start({ kind: 'DIRECT', userId }).catch((err) =>
                setStartError(errorText(err, 'Could not start the chat.'))
              )
            }
          />
        </section>
        <section
          ref={chatRef}
          tabIndex={-1}
          aria-label="Open chat"
          className={cn(
            'min-h-0 min-w-0 flex-col outline-none lg:flex',
            openRowId ? 'flex' : 'hidden'
          )}
        >
          {clientId ? (
            <ClientChatView
              key={`client:${clientId}:${postGroup ?? ''}:${requestId ?? ''}`}
              clientId={clientId}
              meId={meId}
              about={{ postGroup, requestId }}
              drafts={drafts}
              onChange={refresh}
            />
          ) : teamChatId ? (
            <TeamChatView
              key={`team:${teamChatId}`}
              chatId={teamChatId}
              meId={meId}
              people={overview.data?.people ?? []}
              drafts={drafts}
              onChange={refresh}
              onLeft={() => {
                refresh();
                router.push(CHAT_PAGE, { scroll: false });
              }}
            />
          ) : (
            <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-sm">
              <MessagesSquare className="size-8 opacity-40" aria-hidden />
              <p className="text-foreground font-medium">Pick a chat to read and answer</p>
            </div>
          )}
        </section>
      </div>
      <NewChatDialog
        open={creating}
        people={overview.data?.people ?? []}
        onClose={() => setCreating(false)}
        onCreate={start}
      />
    </div>
  );
}
