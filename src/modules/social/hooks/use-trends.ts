import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { TREND_FEEDS_API_ROUTE, trendsUrl } from '../lib/trends.client';
import type { TrendFeedItem, TrendsResponse } from '../types/trend';
import type { TrendReelsResponse } from '../types/trend-reels';
import type { YouTubeTrendsResponse } from '../types/youtube-trend';

export function useTrends(clientId: string, older: boolean) {
  return useSWR<TrendsResponse>(trendsUrl(clientId, { older }), fetcher, {
    // Read once a day, so coming back to the tab needs no new answer.
    revalidateOnFocus: false,
    keepPreviousData: true,
  });
}

export function useTrendReels(clientId: string, older: boolean) {
  return useSWR<TrendReelsResponse>(trendsUrl(clientId, { path: '/reels', older }), fetcher, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });
}

export function useYouTubeTrends(clientId: string) {
  return useSWR<YouTubeTrendsResponse>(trendsUrl(clientId, { path: '/youtube' }), fetcher, {
    revalidateOnFocus: false,
  });
}

/** For owners and admins only. */
export function useTrendFeeds(enabled: boolean) {
  return useSWR<TrendFeedItem[]>(enabled ? TREND_FEEDS_API_ROUTE : null, fetcher);
}
