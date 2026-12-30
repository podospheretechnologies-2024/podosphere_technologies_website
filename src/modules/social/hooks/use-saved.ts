import { useEffect, useRef, useState } from 'react';
import useSWR, { type SWRConfiguration } from 'swr';
import { ApiError, fetcher } from '@/shared/lib/fetcher';
import { freshUrl, refreshInterval, retryAfter } from '../lib/saved-info';
import type { SavedInfo } from '../types/ads';
import { useClientScopeKey } from './use-client-scope';

/** A changed status is read back from Meta or Google after the answer: look once more then. */
const LOOK_AGAIN_AFTER_CHANGE_MS = 6_000;

const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Could not read new numbers.';

/** Numbers of our database, with a way to ask Meta or Google for new ones. */
export function useSaved<T extends SavedInfo>(
  url: string | null,
  config: SWRConfiguration<T> = {}
) {
  const scopeKey = useClientScopeKey();
  const swr = useSWR<T, Error>(url ? [url, scopeKey] : null, ([path]) => fetcher<T>(path), {
    revalidateOnFocus: false,
    refreshInterval,
    onErrorRetry: (error, _key, _config, revalidate, { retryCount }) => {
      const wait = retryAfter(error, retryCount);
      if (wait !== null) setTimeout(() => void revalidate({ retryCount }), wait);
    },
    ...(config as SWRConfiguration<T, Error>),
  });
  const { mutate } = swr;
  // Of one URL each: other dates or another account have nothing to do with them.
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ url: string; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  /** Asks Meta or Google now. When that fails, the numbers on the page stay as they are. */
  const refresh = async () => {
    if (!url || refreshing === url) return;
    setRefreshing(url);
    setFailed(null);
    try {
      await mutate(fetcher<T>(freshUrl(url)), { revalidate: false });
    } catch (error) {
      // Only the wait was too long: the server goes on, and the saved numbers say so.
      if (error instanceof ApiError && error.status === 504) void mutate();
      else setFailed({ url, text: message(error) });
    } finally {
      setRefreshing((now) => (now === url ? null : now));
    }
  };

  /** After a change: the saved numbers now, and again when the change was read back. */
  const reload = () => {
    void mutate();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void mutate(), LOOK_AGAIN_AFTER_CHANGE_MS);
  };

  return {
    ...swr,
    isRefreshing: url !== null && refreshing === url,
    /** Why the last Refresh did not work. */
    refreshError: failed && failed.url === url ? failed.text : null,
    refresh,
    reload,
  };
}

/** What a page hands to its "Updated … ago" line. */
export function savedNoteProps<T extends SavedInfo>(saved: {
  data: T | undefined;
  error: Error | undefined;
  isRefreshing: boolean;
  refreshError: string | null;
  refresh: () => Promise<void>;
}) {
  const { data, error, isRefreshing, refreshError, refresh } = saved;
  return {
    readAt: data?.readAt ?? null,
    refreshing: data?.refreshing ?? false,
    notice: data?.notice ?? null,
    error: refreshError ?? (data ? (error?.message ?? null) : null),
    isRefreshing,
    onRefresh: () => void refresh(),
  };
}
