import type { SegmentedOption } from '@/shared/components/ui/segmented-control';

export const TRENDS_API_ROUTE = '/api/social/trends';

/** After this many days an item sinks and says "may be over". */
export const TREND_FADING_DAYS = 14;
/** After this many days an item is only shown with "Show older ones". */
export const TREND_HIDDEN_DAYS = 30;
/** Older than this is never shown. */
export const TREND_MAX_DAYS = 90;

export const TREND_TITLE_MAX_LENGTH = 300;
export const TREND_NOTE_MAX_LENGTH = 400;
export const TREND_LINK_MAX_LENGTH = 2048;
export const TREND_FEED_NAME_MAX_LENGTH = 100;
export const TREND_MAX_FEEDS = 20;
export const TREND_MAX_IDEAS = 10;

export type TrendOrigin = 'COMPETITOR' | 'OWN_POST' | 'GOOGLE' | 'FEED' | 'MANUAL';
export type TrendKind = 'TOPIC' | 'FORMAT' | 'AUDIO';
export type TrendRegion = 'INDIA' | 'GLOBAL' | 'UNKNOWN';

export const TREND_KINDS: readonly SegmentedOption<TrendKind>[] = [
  { value: 'TOPIC', label: 'Topic' },
  { value: 'FORMAT', label: 'Format' },
  { value: 'AUDIO', label: 'Audio' },
];

export const TREND_REGIONS: readonly SegmentedOption<TrendRegion>[] = [
  { value: 'INDIA', label: 'India' },
  { value: 'GLOBAL', label: 'Global' },
  { value: 'UNKNOWN', label: 'Not known' },
];

/** Headings of the page. None of these sources may ever be called an Instagram trend. */
export const TREND_SECTIONS: readonly { origin: TrendOrigin; label: string }[] = [
  { origin: 'MANUAL', label: 'Added by your team' },
  { origin: 'COMPETITOR', label: 'Working for accounts you follow' },
  { origin: 'OWN_POST', label: "Working on this client's own accounts" },
  { origin: 'FEED', label: 'From your feeds' },
  { origin: 'GOOGLE', label: 'Google searches in India that may fit' },
];

export const TRENDS_HONEST_LINE =
  'This is not a list of Instagram trends. Instagram gives apps no list of trending topics or audio, for India or anywhere else, so every item says where it comes from. Seen a rising reel format or song in the Instagram app? Add it by hand.';

export const GOOGLE_SOURCE_NAME = 'Google searches in India';
export const GOOGLE_FAILED_LINE = 'Google searches could not be read today';
export const GOOGLE_WAITING_LINE =
  'Google searches have not been read yet. They are read once every morning.';

export const AUDIO_REMINDER =
  'A business account may not be allowed to use every song. Check in the Instagram app that this one is offered to the account.';

export const TREND_IDEA_FORMATS = ['reel', 'carousel', 'picture', 'story'] as const;
export type TrendIdeaFormat = (typeof TREND_IDEA_FORMATS)[number];
export const TREND_IDEA_FORMAT_LABELS: Record<TrendIdeaFormat, string> = {
  reel: 'Reel',
  carousel: 'Carousel',
  picture: 'Picture',
  story: 'Story',
};

const DAY_MS = 24 * 60 * 60 * 1000;

export interface TrendAge {
  days: number;
  /** "May be over": sinks to the end of its list. */
  isFading: boolean;
  /** Left out unless the older ones are asked for. */
  isHidden: boolean;
}

export function trendAge(date: Date, now: Date): TrendAge {
  const age = Math.max(0, now.getTime() - date.getTime());
  return {
    days: Math.floor(age / DAY_MS),
    isFading: age > TREND_FADING_DAYS * DAY_MS,
    isHidden: age > TREND_HIDDEN_DAYS * DAY_MS,
  };
}

export function trendAgeLabel(days: number): string {
  if (days === 0) return 'less than a day old';
  return days === 1 ? '1 day old' : `${days} days old`;
}

// ------------------------------------------------------------------------- reels and YouTube

/** Every account costs one or two requests to Instagram a night. */
export const TREND_MAX_ACCOUNTS = 20;

export const REELS_HONEST_LINE =
  'Reels of business and creator accounts you picked, best against their own usual first. This is not a list of Instagram trends: Instagram gives apps no such list. Personal accounts cannot be read.';

/** The start of an own version without AI. A post that starts with [HOLD] cannot go out. */
export const OWN_VERSION_START = '[HOLD: write our own opening line and caption]\n\n';

export const YOUTUBE_TOPIC_MIN_LENGTH = 2;
export const YOUTUBE_TOPIC_MAX_LENGTH = 60;
/** Short videos about a topic: from the last this many days. */
export const YOUTUBE_TOPIC_DAYS = 14;
