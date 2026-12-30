'use client';

import { MessageCircle } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useSWRConfig } from 'swr';
import { cn } from '@/shared/lib/cn';
import type { InboxView } from '../../config/inbox';
import { useClientScopeKey } from '../../hooks/use-client-scope';
import {
  useDebounced,
  useDrafts,
  useInboxList,
  useInboxMembers,
  useInboxSummary,
} from '../../hooks/use-inbox';
import { INBOX_API_ROUTE, NO_INBOX_FILTERS, type InboxFilters } from '../../lib/inbox.client';
import { ChatList } from './chat-list';
import { chatRowId } from './chat-row';
import { ChatThread } from './chat-thread';

const SEARCH_DELAY_MS = 300;

/** `threadId` opens one chat right away, for links from a notification. */
export function InboxPanel({
  threadId = null,
  userName = null,
}: {
  threadId?: string | null;
  /** The signed-in person, for {me} in a saved reply. */
  userName?: string | null;
}) {
  // Another client means other chats, so start fresh.
  const scopeKey = useClientScopeKey();
  return (
    <Inbox
      key={`${scopeKey}:${threadId}`}
      scopeKey={scopeKey}
      threadId={threadId}
      userName={userName}
    />
  );
}

function Inbox({
  scopeKey,
  threadId,
  userName,
}: {
  scopeKey: string;
  threadId: string | null;
  userName: string | null;
}) {
  const [view, setView] = useState<InboxView>('open');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<InboxFilters>(NO_INBOX_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(threadId);
  const [note, setNote] = useState<string | null>(null);
  const { drafts, setDraft } = useDrafts();
  const list = useInboxList(view, useDebounced(search, SEARCH_DELAY_MS), filters);
  const summary = useInboxSummary();
  const { data: members = [] } = useInboxMembers();
  const { mutate } = useSWRConfig();

  const { refresh: refreshList } = list;
  const { mutate: refreshSummary } = summary;
  const refresh = useCallback(() => {
    void refreshList();
    void refreshSummary();
  }, [refreshList, refreshSummary]);

  function back() {
    const id = selectedId;
    setSelectedId(null);
    // Keyboard users land on the chat they came from.
    if (id) requestAnimationFrame(() => document.getElementById(chatRowId(id))?.focus());
  }

  return (
    <div className="border-border bg-surface grid h-[calc(100dvh-17rem)] min-h-[34rem] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-2xl border shadow-sm lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[21rem_minmax(0,1fr)_17rem]">
      <section
        aria-label="Chat list"
        className={cn(
          'border-border min-h-0 min-w-0 flex-col lg:flex lg:border-r',
          selectedId ? 'hidden' : 'flex'
        )}
      >
        <ChatList
          view={view}
          onView={setView}
          search={search}
          onSearch={setSearch}
          filters={filters}
          onFilters={setFilters}
          summary={summary.data}
          members={members}
          threads={list.threads}
          error={list.error}
          hasMore={list.hasMore}
          loadingMore={list.loadingMore}
          onLoadMore={list.loadMore}
          onRetry={refresh}
          selectedId={selectedId}
          onSelect={(id) => {
            setNote(null);
            setSelectedId(id);
          }}
          note={note}
          onBulkDone={(ids) => {
            refresh();
            if (selectedId && ids.includes(selectedId)) {
              void mutate([`${INBOX_API_ROUTE}/${selectedId}`, scopeKey]);
            }
          }}
        />
      </section>
      {selectedId ? (
        <ChatThread
          key={selectedId}
          id={selectedId}
          members={members}
          labelSuggestions={summary.data?.labels ?? []}
          userName={userName}
          drafts={drafts}
          setDraft={setDraft}
          onBack={back}
          onChanged={refresh}
          onGiven={(name) => setNote(`Given to ${name}.`)}
        />
      ) : (
        <div className="bg-background text-muted-foreground hidden flex-col items-center justify-center gap-3 p-8 text-center text-sm lg:flex xl:col-span-2">
          <MessageCircle className="size-8 opacity-40" aria-hidden />
          <p className="text-foreground font-medium">Pick a chat to read and answer</p>
        </div>
      )}
    </div>
  );
}
