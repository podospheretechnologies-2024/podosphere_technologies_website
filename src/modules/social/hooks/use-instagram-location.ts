import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import type { InstagramLocationResponse } from '../types/instagram-location';
import { INTEGRATIONS_API_ROUTE } from './use-channels';
import { useClientScopeKey } from './use-client-scope';

/** The address of the channel's own Facebook Page. Nothing is asked while `needed` is false. */
export function useInstagramLocation(integrationId: string, needed: boolean) {
  const scopeKey = useClientScopeKey();
  return useSWR<InstagramLocationResponse>(
    needed
      ? [
          `${INTEGRATIONS_API_ROUTE}/${encodeURIComponent(integrationId)}/instagram-location`,
          scopeKey,
        ]
      : null,
    ([url]: [string, string]) => fetcher(url),
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
}
