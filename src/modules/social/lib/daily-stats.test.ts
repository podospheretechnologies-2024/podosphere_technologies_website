import { describe, expect, it } from 'vitest';
import { dailyStats, durationLabel, postExtraStats } from './daily-stats';

describe('daily and post numbers', () => {
  it('writes times the way people say them', () => {
    expect([8400, 60_000, 185_000, 7_800_000].map(durationLabel)).toEqual([
      '8.4 s',
      '1 min',
      '3 min 5 s',
      '2 h 10 min',
    ]);
  });

  it('shows the saved numbers only, a zero too, the most useful first', () => {
    expect(
      dailyStats({ likes: 0, reach: 1200, page_follows: 9, profile_views: 3 }, ['profile_views'])
    ).toEqual([
      { label: 'Reach', value: '1,200' },
      { label: 'Likes', value: '0' },
    ]);
  });

  it('gives a post chips only for what it has', () => {
    expect(postExtraStats(null)).toEqual([]);
    expect(postExtraStats({ navigation: { tap_exit: 5 }, linkClicks: 2 })).toEqual([]);
    expect(
      postExtraStats({
        watchTimeAvgMs: 8400,
        skipRate: 41.46,
        follows: 0,
        reactions: { like: 4, love: 2 },
      })
    ).toEqual([
      { label: 'Avg watch time', value: '8.4 s' },
      { label: 'Skipped in 3 s', value: '41.5%' },
      { label: 'Follows', value: '0' },
      { label: 'Reactions', value: '6' },
    ]);
  });
});
