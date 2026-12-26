import { useCallback, useEffect, useState } from 'react';
import useSWR from 'swr';
import useSWRInfinite from 'swr/infinite';
import { fetcher } from '@/shared/lib/fetcher';
import type { InboxView } from '../config/inbox';
import {
  INBOX_API_ROUTE,
  INBOX_AUTO_API_ROUTE,
  INBOX_PAGE_SIZE,
  inboxListUrl,
  mergePages,
  type InboxFilters,
  type InboxMember,
  type SavedReply,
} from '../lib/inbox.client';
import type {
  InboxAutoOverview,
  InboxSummary,
  InboxThreadDetail,
  InboxThreadItem,
} from '../types/inbox';
import { useClientScopeKey } from './use-client-scope';

const LIST_REFRESH_MS = 15_000;
const CHAT_REFRESH_MS = 8_000;
const AUTO_REFRESH_MS = 30_000;

export function useInboxList(view: InboxView, search: string, filters: InboxFilters) {
  const scopeKey = useClientScopeKey();
  const { data, error, size, setSize, mutate, isValidating } = useSWRInfinite<
    InboxThreadItem[],
    Error
  >(
    (index: number, previous: InboxThreadItem[] | null) => {
      if (index > 0 && (previous?.length ?? 0) < INBOX_PAGE_SIZE) return null;
      return [inboxListUrl(view, search, filters, previous?.at(-1)?.lastMessageAt), scopeKey];
    },
    ([url]: [string]) => fetcher<InboxThreadItem[]>(url),
    { refreshInterval: LIST_REFRESH_MS }
  );

  return {
    threads: data ? mergePages(data) : null,
    error,
    hasMore: data?.at(-1)?.length === INBOX_PAGE_SIZE,
    loadingMore: isValidating && Boolean(data) && size > (data?.length ?? 0),
    loadMore: () => void setSize(size + 1),
    refresh: mutate,
  };
}

export function useInboxSummary() {
  const scopeKey = useClientScopeKey();
  return useSWR<InboxSummary, Error>(
    [`${INBOX_API_ROUTE}/summary`, scopeKey],
    ([url]: [string]) => fetcher(url),
    { refreshInterval: LIST_REFRESH_MS }
  );
}

export function useInboxThread(id: string) {
  const scopeKey = useClientScopeKey();
  return useSWR<InboxThreadDetail, Error>(
    [`${INBOX_API_ROUTE}/${id}`, scopeKey],
    ([url]: [string]) => fetcher(url),
    { refreshInterval: CHAT_REFRESH_MS }
  );
}

export function useInboxMembers() {
  const scopeKey = useClientScopeKey();
  return useSWR<InboxMember[], Error>([`${INBOX_API_ROUTE}/members`, scopeKey], ([url]: [string]) =>
    fetcher(url)
  );
}

export function useSavedReplies() {
  const scopeKey = useClientScopeKey();
  return useSWR<SavedReply[], Error>(['/api/social/saved-replies', scopeKey], ([url]: [string]) =>
    fetcher(url)
  );
}

/** Auto replies belong to one client, so nothing is asked while all clients are shown. */
export function useInboxAutoReplies() {
  const scopeKey = useClientScopeKey();
  const hasClient = scopeKey !== 'all' && scopeKey !== 'unassigned';
  const swr = useSWR<InboxAutoOverview, Error>(
    hasClient ? [INBOX_AUTO_API_ROUTE, scopeKey] : null,
    ([url]: [string]) => fetcher(url),
    { refreshInterval: AUTO_REFRESH_MS }
  );
  return { ...swr, hasClient };
}

// Kept outside React so typed text survives a visit to another tab or page of the app.
const savedDrafts = new Map<string, string>();

/** Typed but unsent text, one per key. */
export function useDrafts() {
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(savedDrafts)
  );
  const setDraft = useCallback((key: string, text: string) => {
    if (text) savedDrafts.set(key, text);
    else savedDrafts.delete(key);
    setDrafts(Object.fromEntries(savedDrafts));
  }, []);
  return { drafts, setDraft };
}

/** The current time, kept fresh for texts such as "5h left". */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

export function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}
