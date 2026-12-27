import { describe, expect, it } from 'vitest';
import { channelFilterValue, channelListFilters } from './channel-filter';

describe('channel filter', () => {
  it('drops a channel that the selected client does not have', () => {
    expect(channelFilterValue('ig-1', [{ id: 'ig-1' }, { id: 'fb-1' }])).toBe('ig-1');
    expect(channelFilterValue('ig-1', [{ id: 'ig-2' }])).toBe('all');
    expect(channelFilterValue('ig-1', undefined)).toBe('all');
    expect(channelFilterValue(null, [{ id: 'ig-1' }])).toBe('all');
  });

  it('is on only where the page is filtered by channel', () => {
    expect(channelListFilters('/dashboard/social/calendar', null)).toBe(true);
    expect(channelListFilters('/dashboard/social/analytics', null)).toBe(true);
    expect(channelListFilters('/dashboard/social/analytics', 'publishing')).toBe(true);
    expect(channelListFilters('/dashboard/social/analytics', 'audience')).toBe(false);
    expect(channelListFilters('/dashboard/social/ai', null)).toBe(false);
  });
});
