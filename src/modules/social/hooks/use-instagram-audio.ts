import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import type { InstagramAudioKind, InstagramAudioResponse } from '../types/instagram-audio';
import { INTEGRATIONS_API_ROUTE } from './use-channels';
import { useClientScopeKey } from './use-client-scope';

/** Sounds that a reel of this channel can use; the trending ones without a query. */
export function useInstagramAudio(integrationId: string, kind: InstagramAudioKind, query: string) {
  const scopeKey = useClientScopeKey();
  const search = new URLSearchParams({ type: kind, ...(query ? { q: query } : {}) });
  return useSWR<InstagramAudioResponse>(
    [
      `${INTEGRATIONS_API_ROUTE}/${encodeURIComponent(integrationId)}/instagram-audio?${search}`,
      scopeKey,
    ],
    ([url]: [string, string]) => fetcher(url),
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
}
