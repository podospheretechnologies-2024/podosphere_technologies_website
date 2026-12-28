import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { TREND_FEEDS_API_ROUTE, trendsUrl } from '../lib/trends.client';
import type { TrendFeedItem, TrendsResponse } from '../types/trend';

export function useTrends(clientId: string, older: boolean) {
  return useSWR<TrendsResponse>(trendsUrl(clientId, { older }), fetcher, {
    // Read once a day, so coming back to the tab needs no new answer.
    revalidateOnFocus: false,
    keepPreviousData: true,
  });
}

/** For owners and admins only. */
export function useTrendFeeds(enabled: boolean) {
  return useSWR<TrendFeedItem[]>(enabled ? TREND_FEEDS_API_ROUTE : null, fetcher);
}
