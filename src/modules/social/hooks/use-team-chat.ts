import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { CHAT_POLL_MS, CHAT_UNREAD_POLL_MS } from '../config/client-chat';
import { TEAM_CHAT_ROUTE, TEAM_CHAT_UNREAD_ROUTE } from '../lib/team-chat.client';
import type { ChatUnread, TeamChatOverview } from '../types/team-chat';

/** Direct chats, groups, teammates and mentions in notes. */
export function useTeamChatOverview() {
  return useSWR<TeamChatOverview>(TEAM_CHAT_ROUTE, fetcher, { refreshInterval: CHAT_POLL_MS });
}

/** Number on the menu entry "Chat". */
export function useChatUnread(): number {
  const { data } = useSWR<ChatUnread>(TEAM_CHAT_UNREAD_ROUTE, fetcher, {
    refreshInterval: CHAT_UNREAD_POLL_MS,
  });
  return data?.total ?? 0;
}
