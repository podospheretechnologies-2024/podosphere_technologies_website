import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { CHAT_ASSIGN_API_ROUTE } from '../lib/chat-assign.client';
import type { ChatAssignOverview } from '../types/chat-assign';
import { useClientScopeKey } from './use-client-scope';

/** These settings belong to one client, so nothing is asked while all clients are shown. */
export function useChatAssign() {
  const scopeKey = useClientScopeKey();
  const hasClient = scopeKey !== 'all' && scopeKey !== 'unassigned';
  const swr = useSWR<ChatAssignOverview, Error>(
    hasClient ? [CHAT_ASSIGN_API_ROUTE, scopeKey] : null,
    ([url]: [string]) => fetcher(url)
  );
  return { ...swr, hasClient };
}
