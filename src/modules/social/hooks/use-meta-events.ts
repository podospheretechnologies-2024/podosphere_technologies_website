import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { INBOX_API_ROUTE } from '../lib/inbox.client';
import type { ChatAdSource, MetaAdNotice } from '../types/meta-events';
import { useClientScopeKey } from './use-client-scope';

/** What Meta said about the ad accounts on screen. */
export function useAdNotices(enabled: boolean) {
  const scopeKey = useClientScopeKey();
  return useSWR<MetaAdNotice[], Error>(
    enabled ? ['/api/social/meta/events?object=ad_account', scopeKey] : null,
    ([url]: [string]) => fetcher(url),
    { revalidateOnFocus: false }
  );
}

/** The ad that brought a person to a chat. Null as `threadId`: nothing to ask. */
export function useChatAdSource(threadId: string | null) {
  const scopeKey = useClientScopeKey();
  return useSWR<{ source: ChatAdSource | null }, Error>(
    threadId ? [`${INBOX_API_ROUTE}/${threadId}/ad-source`, scopeKey] : null,
    ([url]: [string]) => fetcher(url),
    { revalidateOnFocus: false }
  );
}
