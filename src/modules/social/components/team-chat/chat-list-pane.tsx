'use client';

import { MessagesSquare, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { useNow } from '../../hooks/use-inbox';
import {
  chatRows,
  filterChatRows,
  peopleWithoutChat,
  rowId,
  type ChatFilter,
} from '../../lib/team-chat.client';
import type { AgencyChatListItem } from '../../types/client-chat';
import type { TeamChatOverview } from '../../types/team-chat';
import { ListSkeleton } from '../inbox/chat-list';
import { ErrorLine } from '../inbox/inbox-fields';
import { ChatListRow } from './chat-list-row';
import { PersonLine } from './people-picker';

const FILTERS: { value: ChatFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'client', label: 'Clients' },
  { value: 'team', label: 'Team' },
];

interface ChatListPaneProps {
  clients: AgencyChatListItem[] | undefined;
  overview: TeamChatOverview | undefined;
  errors: string[];
  /** `rowId` of the open chat. */
  openRowId?: string;
  onNew: () => void;
  onMessagePerson: (userId: string) => void;
}

/** Clients, teammates and groups in one list. */
export function ChatListPane({
  clients,
  overview,
  errors,
  openRowId,
  onNew,
  onMessagePerson,
}: ChatListPaneProps) {
  const [filter, setFilter] = useState<ChatFilter>('all');
  const [search, setSearch] = useState('');
  const now = new Date(useNow());
  const rows = filterChatRows(chatRows(clients ?? [], overview), filter, search);
  const people =
    filter === 'client'
      ? []
      : peopleWithoutChat(overview?.people ?? [], overview?.chats ?? [], search);
  const loading = errors.length === 0 && (!clients || !overview);

  return (
    <>
      <div className="border-border space-y-2.5 border-b p-3">
        <div className="flex gap-2">
          <label className="border-border focus-within:border-primary flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border px-3">
            <Search className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search chats and people"
              aria-label="Search chats and people"
              className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <Button size="sm" className="h-9 shrink-0" onClick={onNew}>
            <Plus className="size-3.5" aria-hidden />
            New
          </Button>
        </div>
        <div role="group" aria-label="Which chats to show" className="flex flex-wrap gap-1">
          {FILTERS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={cn(
                'rounded-full px-2.5 py-1 text-xs font-medium transition',
                filter === value
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-surface-muted hover:text-foreground'
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {errors.length > 0 && (
          <div className="space-y-2 p-3">
            {errors.map((error) => (
              <ErrorLine key={error}>{error}</ErrorLine>
            ))}
          </div>
        )}
        {rows.length > 0 && (
          <ul aria-label="Chats">
            {rows.map((row) => (
              <ChatListRow key={rowId(row)} row={row} active={rowId(row) === openRowId} now={now} />
            ))}
          </ul>
        )}
        {people.length > 0 && (
          <section aria-label="People without a chat">
            <h3 className="text-muted-foreground px-3 pt-3 pb-1 text-xs font-semibold">
              Start a chat
            </h3>
            <ul>
              {people.map((person) => (
                <li key={person.id}>
                  <button
                    type="button"
                    onClick={() => onMessagePerson(person.id)}
                    className="hover:bg-surface-muted/60 flex w-full items-center gap-3 px-3 py-2"
                  >
                    <PersonLine person={person} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {rows.length === 0 && people.length === 0 && loading && <ListSkeleton />}
        {rows.length === 0 && people.length === 0 && !loading && errors.length === 0 && (
          <div className="text-muted-foreground flex flex-col items-center gap-2 px-6 py-14 text-center text-sm">
            <MessagesSquare className="size-8 opacity-40" aria-hidden />
            <p className="text-foreground font-medium">
              {search.trim() ? 'Nothing found' : 'No chats yet'}
            </p>
            <p className="text-xs leading-relaxed">
              {search.trim()
                ? 'Try another name.'
                : 'Use New to write to a teammate or start a group.'}
            </p>
          </div>
        )}
      </div>
    </>
  );
}
