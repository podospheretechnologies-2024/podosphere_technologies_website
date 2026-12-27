import type { AnalyticsSummary } from '../types/analytics';

/** The same summary for one channel: the page and its download both show this. */
export function filterSummary(data: AnalyticsSummary, channelId: string): AnalyticsSummary {
  if (channelId === 'all') return data;

  const channels = data.channels.filter((channel) => channel.id === channelId);
  const channel = channels[0];
  const posts = data.posts.filter((post) => post.channel.id === channelId);
  const activity = data.activity.filter((item) => item.channelId === channelId);
  const published = channel?.published ?? 0;
  const failed = channel?.failed ?? 0;
  const attempted = published + failed;

  return {
    ...data,
    totals: {
      published,
      failed,
      scheduled: channel?.scheduled ?? 0,
      drafts: channel?.drafts ?? 0,
    },
    successRate: attempted > 0 ? Math.round((published / attempted) * 100) : null,
    channels,
    activity,
    posts,
  };
}
