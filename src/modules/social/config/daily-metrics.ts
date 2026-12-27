/** Sync state of the account's daily numbers; its `lastError` tells the page why they are missing. */
export const INSIGHTS_KIND = 'insights';

/** The four daily numbers every report has shown from the start. */
export const MAIN_DAILY_METRICS = [
  'reach',
  'impressions',
  'profile_views',
  'website_clicks',
] as const;

export interface DailyMetric {
  /** `SocialInsightDaily.metric`, see `account-insights.ts`. */
  key: string;
  label: string;
  format?: 'duration';
}

/**
 * Daily numbers that can be added up over a range, the most useful first. `page_follows` is left
 * out: it is a level, and the follower count shows the same thing.
 */
export const DAILY_METRICS: DailyMetric[] = [
  { key: 'reach', label: 'Reach' },
  { key: 'impressions', label: 'Views' },
  { key: 'accounts_engaged', label: 'Accounts engaged' },
  { key: 'total_interactions', label: 'Interactions' },
  { key: 'post_engagements', label: 'Post engagement' },
  { key: 'follows', label: 'New follows' },
  { key: 'unfollows', label: 'Unfollows' },
  { key: 'profile_views', label: 'Profile views' },
  { key: 'website_clicks', label: 'Website clicks' },
  { key: 'profile_links_taps', label: 'Profile button taps' },
  { key: 'total_actions', label: 'Page button clicks' },
  { key: 'video_views', label: 'Video views' },
  { key: 'video_view_time_ms', label: 'Video watch time', format: 'duration' },
  { key: 'reactions', label: 'Reactions' },
  { key: 'likes', label: 'Likes' },
  { key: 'comments', label: 'Comments' },
  { key: 'saves', label: 'Saves' },
  { key: 'shares', label: 'Shares' },
  { key: 'replies', label: 'Story replies' },
  { key: 'reposts', label: 'Reposts' },
  { key: 'reach.followers', label: 'Reach: followers' },
  { key: 'reach.non_followers', label: 'Reach: non-followers' },
  { key: 'reach.reels', label: 'Reach: reels' },
  { key: 'reach.feed', label: 'Reach: posts' },
  { key: 'reach.story', label: 'Reach: stories' },
  { key: 'reach.ad', label: 'Reach: ads' },
  { key: 'views.followers', label: 'Views: followers' },
  { key: 'views.non_followers', label: 'Views: non-followers' },
  { key: 'views.reels', label: 'Views: reels' },
  { key: 'views.feed', label: 'Views: posts' },
  { key: 'views.story', label: 'Views: stories' },
  { key: 'views.ad', label: 'Views: ads' },
  { key: 'views.from_ads', label: 'Views from ads' },
  { key: 'views.from_followers', label: 'Views from followers' },
];
