/**
 * Which posts of an account did clearly better than that account's own usual. The rule compares an
 * account only with itself, so a small account can have a post here and a big one can have none.
 */
/** 'post' = the source does not say what it is, as with Facebook. */
export type PostFormat = 'video' | 'carousel' | 'picture' | 'post';

export interface ScoredPost {
  id: string;
  at: Date;
  format: PostFormat;
  likes: number;
  comments: number;
}

export interface Outlier {
  id: string;
  /** Rounded down to one decimal, so that it never says more than it was. */
  multiple: number;
  /** Compared with posts of the same format, not with all of them. */
  sameFormat: boolean;
}

export interface OutlierResult {
  outliers: Outlier[];
  /** Posts there were to compare with. */
  sample: number;
  hasEnough: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Other posts needed to say what is usual. */
export const OUTLIER_MIN_SAMPLE = 8;
export const OUTLIER_MIN_MULTIPLE = 2;
/** With 2 likes as usual, 4 likes are chance. */
export const OUTLIER_MIN_EXTRA = 20;
/** Usual = the last 90 days. */
const SAMPLE_DAYS = 90;
/** A post of yesterday is still collecting likes, so it does not lower what is usual. */
const SETTLED_DAYS = 2;

export function toPostFormat(mediaType: string): PostFormat {
  const type = mediaType.toUpperCase();
  if (type.includes('CAROUSEL')) return 'carousel';
  if (/VIDEO|REEL/.test(type)) return 'video';
  return type.includes('IMAGE') ? 'picture' : 'post';
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const score = (post: ScoredPost) => post.likes + post.comments;

export interface PostScore extends Outlier {
  /** Clearly better than usual, and not by chance. */
  isClear: boolean;
}

/**
 * Every post against what is usual for its account, best first. Left out: posts older than `newest`
 * days, posts with hidden likes, and posts there is too little to compare with.
 */
export function scorePosts(
  posts: readonly ScoredPost[],
  now: Date,
  newest: number
): { scores: PostScore[]; sample: number } {
  const ageDays = (post: ScoredPost) => (now.getTime() - post.at.getTime()) / DAY_MS;
  // Instagram gives 0 likes for a post whose likes are hidden; such a post says nothing.
  const counted = posts.filter((post) => {
    const age = ageDays(post);
    return post.likes > 0 && age >= 0 && age <= SAMPLE_DAYS;
  });
  const settled = counted.filter((post) => ageDays(post) >= SETTLED_DAYS);
  const scores = counted.flatMap((post): PostScore[] => {
    if (ageDays(post) > newest) return [];
    const others = settled.filter((other) => other.id !== post.id);
    const alike = others.filter((other) => other.format === post.format);
    const sameFormat = alike.length >= OUTLIER_MIN_SAMPLE;
    const base = sameFormat ? alike : others;
    if (base.length < OUTLIER_MIN_SAMPLE) return [];
    const usual = median(base.map(score));
    const multiple = Math.floor((score(post) / usual) * 10) / 10;
    const isClear = multiple >= OUTLIER_MIN_MULTIPLE && score(post) - usual >= OUTLIER_MIN_EXTRA;
    return [{ id: post.id, multiple, sameFormat, isClear }];
  });
  return { scores: scores.sort((a, b) => b.multiple - a.multiple), sample: settled.length };
}

/** `newest`: only posts from the last this many days can be a result. */
export function findOutliers(
  posts: readonly ScoredPost[],
  now: Date,
  newest: number
): OutlierResult {
  const { scores, sample } = scorePosts(posts, now, newest);
  return {
    outliers: scores
      .filter(({ isClear }) => isClear)
      .map(({ id, multiple, sameFormat }) => ({ id, multiple, sameFormat })),
    sample,
    hasEnough: sample > OUTLIER_MIN_SAMPLE,
  };
}

const FORMAT_NAMES: Record<PostFormat, { one: string; many: string }> = {
  video: { one: 'Reel or video', many: 'reels and videos' },
  carousel: { one: 'Carousel', many: 'carousels' },
  picture: { one: 'Picture', many: 'pictures' },
  post: { one: 'Post', many: 'posts' },
};

/** "Reel or video. 2.4x this account's usual likes and comments on reels and videos." */
export function outlierDetail(format: PostFormat, { multiple, sameFormat }: Outlier): string {
  const { one, many } = FORMAT_NAMES[format];
  return `${one}. ${multiple}x this account's usual likes and comments${sameFormat ? ` on ${many}` : ''}`;
}
