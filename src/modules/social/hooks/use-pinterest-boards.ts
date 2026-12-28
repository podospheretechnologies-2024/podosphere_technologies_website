import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import type { PinterestBoardsResponse } from '../types/pinterest';
import { INTEGRATIONS_API_ROUTE } from './use-channels';
import { useClientScopeKey } from './use-client-scope';

/** Boards of a Pinterest channel, asked from Pinterest each time the composer opens. */
export function usePinterestBoards(integrationId: string) {
  const scopeKey = useClientScopeKey();
  return useSWR<PinterestBoardsResponse>(
    [`${INTEGRATIONS_API_ROUTE}/${encodeURIComponent(integrationId)}/boards`, scopeKey],
    ([url]: [string, string]) => fetcher(url),
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
}
