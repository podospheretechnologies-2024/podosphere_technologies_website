import { describe, expect, it } from 'vitest';
import type { AnalyticsSummary } from '../types/analytics';
import { filterSummary } from './analytics-filter';

const channel = (
  id: string,
  published: number,
  failed: number,
  scheduled: number,
  drafts: number
) =>
  ({ id, name: id, published, failed, scheduled, drafts }) as AnalyticsSummary['channels'][number];
const post = (id: string, channelId: string) =>
  ({ id, channel: { id: channelId } }) as AnalyticsSummary['posts'][number];

const data: AnalyticsSummary = {
  totals: { published: 5, failed: 1, scheduled: 9, drafts: 4 },
  successRate: 83,
  channels: [channel('ig', 3, 1, 2, 1), channel('fb', 2, 0, 7, 3)],
  activity: [{ date: '2026-12-01T00:00:00Z', outcome: 'published', channelId: 'fb' }],
  posts: [post('1', 'ig'), post('2', 'fb')],
};

describe('filterSummary', () => {
  it('keeps everything for all channels', () => {
    expect(filterSummary(data, 'all')).toBe(data);
  });

  it('counts only the chosen channel, scheduled posts and drafts too', () => {
    const view = filterSummary(data, 'ig');
    expect(view.totals).toEqual({ published: 3, failed: 1, scheduled: 2, drafts: 1 });
    expect(view.successRate).toBe(75);
    expect(view.channels.map((c) => c.id)).toEqual(['ig']);
    expect(view.posts.map((p) => p.id)).toEqual(['1']);
    expect(view.activity).toEqual([]);
  });
});
