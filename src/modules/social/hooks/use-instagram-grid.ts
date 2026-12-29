import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import type { InstagramGrid } from '../types/bio';
import { useClientScopeKey } from './use-client-scope';
import { POSTS_API_ROUTE } from './use-posts';

/** The profile grid of one Instagram channel; nothing is asked without a channel. */
export function useInstagramGrid(channelId: string | null) {
  const scopeKey = useClientScopeKey();
  const url = channelId ? `${POSTS_API_ROUTE}/grid?channel=${encodeURIComponent(channelId)}` : null;
  return useSWR<InstagramGrid>(url ? [url, scopeKey] : null, ([path]: [string]) =>
    fetcher<InstagramGrid>(path)
  );
}
