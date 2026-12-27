'use client';

import { useSearchParams } from 'next/navigation';
import { channelFilterValue } from '../lib/channel-filter';
import { replaceQueryParam } from '../lib/query-param.client';
import { useChannels } from './use-channels';

/**
 * The chosen channel of the open page, or 'all'. It lives in the address (?channel=), so the list on
 * the left and the picker on the page always agree. A channel of another client counts as 'all'.
 */
export function useChannelFilter(): [string, (channelId: string) => void] {
  const wanted = useSearchParams().get('channel');
  const { data } = useChannels();
  return [
    channelFilterValue(wanted, data?.channels),
    (channelId) => replaceQueryParam('channel', channelId === 'all' ? null : channelId),
  ];
}
