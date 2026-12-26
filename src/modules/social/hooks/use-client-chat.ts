import useSWR from 'swr';
import { apiFetch, fetcher } from '@/shared/lib/fetcher';
import { CHAT_POLL_MS, CHAT_UNREAD_POLL_MS } from '../config/client-chat';
import { AGENCY_CHAT_ROUTE, PORTAL_CHAT_UNREAD_ROUTE } from '../lib/client-chat.client';
import type { AgencyChatListItem, ChatPage } from '../types/client-chat';
import { useClientScopeKey } from './use-client-scope';

/** Newest page of a chat. SWR stops looking while the page is hidden and looks again on return. */
export function useChatPage<T extends ChatPage = ChatPage>(route: string | null) {
  return useSWR<T>(route, fetcher, { refreshInterval: CHAT_POLL_MS });
}

export function useAgencyChatList() {
  const scopeKey = useClientScopeKey();
  return useSWR<AgencyChatListItem[]>(
    [AGENCY_CHAT_ROUTE, scopeKey],
    ([url]: [string, string]) => apiFetch<AgencyChatListItem[]>(url),
    { refreshInterval: CHAT_POLL_MS }
  );
}

/** Number on the portal's Chat tab. */
export function usePortalChatUnread(enabled: boolean): number {
  const { data } = useSWR<{ unread: number }>(enabled ? PORTAL_CHAT_UNREAD_ROUTE : null, fetcher, {
    refreshInterval: CHAT_UNREAD_POLL_MS,
  });
  return enabled ? (data?.unread ?? 0) : 0;
}
