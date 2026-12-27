/** Pages where the channel list on the left filters what is shown. */
export function channelListFilters(pathname: string, tab: string | null): boolean {
  if (/\/social\/calendar(\/|$)/.test(pathname)) return true;
  return /\/social\/analytics(\/|$)/.test(pathname) && tab !== 'audience';
}

/** The channel from the address when the selected client has it, else 'all'. */
export function channelFilterValue(
  wanted: string | null,
  channels: readonly { id: string }[] | undefined
): string {
  return wanted && channels?.some((channel) => channel.id === wanted) ? wanted : 'all';
}
