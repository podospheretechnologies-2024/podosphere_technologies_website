import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import type { InsightsPreset, InsightsResponse } from '../types/insights';
import { useClientScopeKey } from './use-client-scope';

export const INSIGHTS_API_ROUTE = '/api/social/insights';

export interface InsightsRangeInput {
  preset: InsightsPreset;
  from?: string;
  to?: string;
}

export function insightsRangeQuery({ preset, from, to }: InsightsRangeInput): string {
  return new URLSearchParams(
    preset === 'custom' && from && to ? { preset, from, to } : { preset: preset === 'custom' ? '7d' : preset }
  ).toString();
}

/** SWR keyed by the client switcher so numbers never leak across clients. */
export function useInsights(range: InsightsRangeInput) {
  const scopeKey = useClientScopeKey();
  return useSWR<InsightsResponse, Error>(
    [`${INSIGHTS_API_ROUTE}?${insightsRangeQuery(range)}`, scopeKey],
    ([url]: [string, string]) => fetcher<InsightsResponse>(url),
    { revalidateOnFocus: false }
  );
}
