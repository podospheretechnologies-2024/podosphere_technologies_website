import { useEffect, useRef } from 'react';
import useSWR from 'swr';
import { apiFetch, fetcher } from '@/shared/lib/fetcher';
import { CHAT_POLL_MS, CHAT_UNREAD_POLL_MS } from '../config/client-chat';
import {
  AGENCY_CHAT_ROUTE,
  markChatRead,
  PORTAL_CHAT_UNREAD_ROUTE,
} from '../lib/client-chat.client';
import type { AgencyChatListItem, ChatPage } from '../types/client-chat';
import { useClientScopeKey } from './use-client-scope';

/** Newest page of a chat. SWR stops looking while the page is hidden and looks again on return. */
export function useChatPage<T = ChatPage>(route: string | null) {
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

/**
 * Tells the server which message was seen last. `newestId` is the newest message of someone else.
 * Only a message that is really on screen counts as read.
 */
export function useMarkRead(route: string, newestId: string | undefined, onRead?: () => void) {
  const readUpTo = useRef<string | null>(null);
  const done = useRef(onRead);

  useEffect(() => {
    done.current = onRead;
  }, [onRead]);

  useEffect(() => {
    if (!newestId) return;
    function markSeen() {
      const id = newestId;
      if (!id || document.visibilityState !== 'visible' || readUpTo.current === id) return;
      readUpTo.current = id;
      markChatRead(route, id)
        .then(() => done.current?.())
        .catch(() => {
          readUpTo.current = null;
        });
    }
    markSeen();
    document.addEventListener('visibilitychange', markSeen);
    return () => document.removeEventListener('visibilitychange', markSeen);
  }, [newestId, route]);
}
