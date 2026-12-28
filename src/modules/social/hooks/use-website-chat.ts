import useSWR from 'swr';
import { loadWebsiteChannels, WEBSITE_CHAT_API_ROUTE } from '../lib/website-chat.client';
import type { WebsiteChannelList } from '../types/website-chat';
import { useClientScopeKey } from './use-client-scope';

/** A website belongs to one client, so nothing is asked while all clients are shown. */
export function useWebsiteChannels() {
  const scopeKey = useClientScopeKey();
  const clientId = scopeKey === 'all' || scopeKey === 'unassigned' ? null : scopeKey;
  const swr = useSWR<WebsiteChannelList, Error>(
    clientId ? [WEBSITE_CHAT_API_ROUTE, clientId] : null,
    ([, id]: [string, string]) => loadWebsiteChannels(id)
  );
  return { ...swr, clientId };
}
