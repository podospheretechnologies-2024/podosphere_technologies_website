'use client';

import { MessageCircle, Search, SlidersHorizontal } from 'lucide-react';
import { useRef, useState } from 'react';
import { cn } from '@/shared/lib/cn';
import type { InboxView } from '../../config/inbox';
import { useOwnOnly } from '../../hooks/use-client-rights';
import { useNow } from '../../hooks/use-inbox';
import { assignableMembers } from '../../lib/inbox-access';
import {
  bulkDoneText,
  errorText,
  NO_INBOX_FILTERS,
  type InboxFilters,
  type InboxMember,
} from '../../lib/inbox.client';
import { bulkUpdateInbox } from '../../lib/inbox-tools.client';
import type { InboxSummary, InboxThreadItem } from '../../types/inbox';
import type { InboxBulkInput } from '../../types/inbox-tools';
import { BulkBar } from './bulk-bar';
import { ChatFilters } from './chat-filters';
import { ChatRow } from './chat-row';
import { ErrorLine } from './inbox-fields';
import { OwnOnlyLine } from './own-only-line';

const VIEWS: { value: InboxView; label: string; title: string }[] = [
  { value: 'open', label: 'Open', title: 'All chats that are not closed' },
  { value: 'unread', label: 'Unread', title: 'New messages nobody has opened' },
  { value: 'waiting', label: 'Waiting', title: 'The person is waiting for an answer' },
  { value: 'mine', label: 'Mine', title: 'Assigned to you' },
  { value: 'closed', label: 'Closed', title: 'Finished chats' },
];

const EMPTY_TEXT: Record<InboxView, string> = {
  open: 'New messages, comments and website chats show up here.',
  unread: 'You have read everything.',
  waiting: 'Nobody is waiting for an answer.',
  mine: 'Chats assigned to you show up here.',
  closed: 'Chats you close show up here.',
};

export interface ChatListProps {
  view: InboxView;
  onView: (view: InboxView) => void;
  search: string;
  onSearch: (search: string) => void;
  filters: InboxFilters;
  onFilters: (filters: InboxFilters) => void;
  summary: InboxSummary | undefined;
  members: InboxMember[];
  /** Null until the first page is here. */
  threads: InboxThreadItem[] | null;
  error: Error | undefined;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Said above the list, such as who got a chat. */
  note?: string | null;
  /** These chats were changed together. */
  onBulkDone: (ids: string[]) => void;
}

export function ChatList(props: ChatListProps) {
  const { view, search, filters, summary, threads, error, selectedId } = props;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const now = useNow();
  const ownOnly = useOwnOnly();
  const filterCount = Object.entries(filters).filter(
    ([name, value]) => value && !(name === 'assigneeId' && view === 'mine')
  ).length;
  const narrowed = filterCount > 0 || search.trim() !== '';

  // The ticked chats. Null while nobody is selecting.
  const [ticked, setTicked] = useState<ReadonlySet<string> | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDone, setBulkDone] = useState<string | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const selectButtonRef = useRef<HTMLButtonElement>(null);
  // Only what is on screen: a chat can leave the list while someone is still ticking.
  const shown = threads?.length ?? 0;
  const chosenThreads = threads?.filter((thread) => ticked?.has(thread.id)) ?? [];
  const chosen = chosenThreads.map(({ id }) => id);

  function select(next: ReadonlySet<string> | null) {
    setTicked(next);
    setBulkDone(null);
    setBulkError(null);
  }

  function clearFilters() {
    select(null);
    props.onFilters(NO_INBOX_FILTERS);
    props.onSearch('');
  }

  function toggle(id: string) {
    if (bulkBusy) return;
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    select(next);
  }

  function stopSelecting() {
    select(null);
    selectButtonRef.current?.focus();
  }

  async function runBulk(input: Omit<InboxBulkInput, 'ids'>) {
    if (bulkBusy) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const result = await bulkUpdateInbox(chosen, input, props.onBulkDone);
      // Someone may have pressed Cancel in the meantime.
      setTicked((current) => current && new Set());
      setBulkDone(bulkDoneText(input, result, props.members));
      // The pressed button goes away with the bar.
      selectButtonRef.current?.focus();
    } catch (err) {
      setBulkError(errorText(err, 'That did not work. Try again.'));
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <>
      <div className="border-border space-y-2.5 border-b p-3">
        <div className="flex gap-2">
          <label className="border-border focus-within:border-primary flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border px-3">
            <Search className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
            <input
              type="search"
              value={search}
              onChange={(event) => {
                select(null);
                props.onSearch(event.target.value);
              }}
              placeholder="Search names and messages"
              aria-label="Search names and messages"
              className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-xs"
            />
          </label>
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
            className={cn(
              'border-border hover:bg-surface-muted flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium',
              filtersOpen && 'bg-surface-muted'
            )}
          >
            <SlidersHorizontal className="size-3.5" aria-hidden />
            Filters{filterCount > 0 && ` (${filterCount})`}
          </button>
        </div>
        {filtersOpen && (
          <ChatFilters
            filters={filters}
            onChange={(next) => {
              select(null);
              props.onFilters(next);
            }}
            onClear={clearFilters}
            labels={summary?.labels ?? []}
            members={props.members}
            hideAssignee={view === 'mine' || ownOnly.limited}
          />
        )}
        <OwnOnlyLine what="chats and all public comments" />
        <div className="flex items-end justify-between gap-2">
          <div role="group" aria-label="Which chats to show" className="flex flex-wrap gap-1">
            {VIEWS.map((option) => {
              const count = option.value === 'closed' ? undefined : summary?.[option.value];
              return (
                <button
                  key={option.value}
                  type="button"
                  title={option.title}
                  aria-pressed={view === option.value}
                  onClick={() => {
                    select(null);
                    props.onView(option.value);
                  }}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-xs font-medium transition',
                    view === option.value
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-surface-muted hover:text-foreground'
                  )}
                >
                  {option.label}
                  {count !== undefined && <span className="ml-1 tabular-nums">{count}</span>}
                </button>
              );
            })}
          </div>
          <button
            ref={selectButtonRef}
            type="button"
            aria-pressed={ticked !== null}
            aria-label="Select chats"
            title="Tick several chats and change them together"
            disabled={ticked === null && !threads?.length}
            onClick={() => (ticked ? stopSelecting() : select(new Set()))}
            className={cn(
              'shrink-0 rounded-full px-2.5 py-1 text-xs font-medium underline disabled:no-underline disabled:opacity-50',
              ticked ? 'bg-surface-muted' : 'hover:bg-surface-muted'
            )}
          >
            Select
          </button>
        </div>
      </div>

      {ticked && (
        <div className="border-border border-b">
          <label className="flex min-h-10 cursor-pointer items-center gap-3 px-3 text-sm">
            <input
              type="checkbox"
              ref={(box) => {
                if (box) box.indeterminate = chosen.length > 0 && chosen.length < shown;
              }}
              checked={shown > 0 && chosen.length === shown}
              disabled={bulkBusy || shown === 0}
              onChange={() =>
                select(new Set(chosen.length === shown ? [] : threads?.map(({ id }) => id)))
              }
              className="accent-primary size-5"
            />
            Select all shown
          </label>
          {chosen.length > 0 && (
            <BulkBar
              count={chosen.length}
              members={assignableMembers(
                props.members,
                chosenThreads.map((thread) => thread.clientId)
              )}
              allowNobody={chosenThreads.every((thread) =>
                ownOnly.mayLeaveToNobody(thread.clientId)
              )}
              busy={bulkBusy}
              onAction={(input) => void runBulk(input)}
              onCancel={stopSelecting}
            />
          )}
          {bulkError && (
            <div className="p-3">
              <ErrorLine>{bulkError}</ErrorLine>
            </div>
          )}
        </div>
      )}
      <p role="status">
        {(bulkDone ?? props.note) && (
          <span className="border-border block border-b px-3 py-2 text-xs">
            {bulkDone ?? props.note}
          </span>
        )}
      </p>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && (
          <div className="space-y-2 px-4 py-4 text-sm" role="alert">
            <p className="text-danger">{error.message}</p>
            <button type="button" onClick={props.onRetry} className="font-medium underline">
              Try again
            </button>
          </div>
        )}
        {!threads && !error && <ListSkeleton />}
        {threads?.length === 0 && (
          <div className="text-muted-foreground flex flex-col items-center gap-2 px-6 py-14 text-center text-sm">
            <MessageCircle className="size-8 opacity-40" aria-hidden />
            <p className="text-foreground font-medium">
              {narrowed ? 'No chats match' : 'No chats here'}
            </p>
            <p className="text-xs leading-relaxed">
              {narrowed ? 'Try a different search or filter.' : EMPTY_TEXT[view]}
            </p>
            {narrowed && (
              <button type="button" onClick={clearFilters} className="font-medium underline">
                Clear filters
              </button>
            )}
          </div>
        )}
        {threads && threads.length > 0 && (
          <ul aria-label="Chats">
            {threads.map((thread) => (
              <ChatRow
                key={thread.id}
                thread={thread}
                now={new Date(now)}
                active={thread.id === selectedId}
                onSelect={() => props.onSelect(thread.id)}
                ticked={chosen.includes(thread.id)}
                onTick={ticked ? () => toggle(thread.id) : undefined}
              />
            ))}
          </ul>
        )}
        {props.hasMore && (
          <button
            type="button"
            onClick={props.onLoadMore}
            disabled={props.loadingMore}
            className="hover:bg-surface-muted w-full py-3 text-sm font-medium disabled:opacity-60"
          >
            {props.loadingMore ? 'Loading…' : 'Load older chats'}
          </button>
        )}
      </div>
      <p className="border-border text-muted-foreground border-t px-3 py-2 text-[11px]">
        WhatsApp chats stay in RockitCRM for now.
      </p>
    </>
  );
}

export function ListSkeleton() {
  return (
    <div role="status">
      <span className="sr-only">Loading chats</span>
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} aria-hidden className="flex animate-pulse items-center gap-3 px-3 py-3">
          <span className="bg-surface-muted size-11 rounded-full" />
          <span className="flex-1 space-y-2">
            <span className="bg-surface-muted block h-3 w-2/5 rounded" />
            <span className="bg-surface-muted block h-2.5 w-4/5 rounded" />
          </span>
        </div>
      ))}
    </div>
  );
}
