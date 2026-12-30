import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import type { WhatsAppOverview } from '../types/whatsapp';
import { useClientScopeKey } from './use-client-scope';

export const WHATSAPP_API_ROUTE = '/api/social/whatsapp';

/** While the server asks Meta again, look every few seconds for the new answer. */
const LOOK_AGAIN_MS = 5_000;

export function useWhatsApp() {
  const scopeKey = useClientScopeKey();
  return useSWR<WhatsAppOverview>([WHATSAPP_API_ROUTE, scopeKey], ([url]) => fetcher(url), {
    revalidateOnFocus: false,
    refreshInterval: (data) => (data?.saved?.refreshing ? LOOK_AGAIN_MS : 0),
  });
}
