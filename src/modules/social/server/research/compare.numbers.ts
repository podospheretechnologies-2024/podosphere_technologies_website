/**
 * The numbers of the compare table. Pure: no database, no AI. Every account is counted the same way,
 * from its own posts, so that ours and theirs can stand side by side.
 */
import { COMPARE_DAYS } from '../../config/research';
import type { AccountNumbers, ComparePost } from '../../types/research';
import { toPostFormat } from '../trends/outliers';

export type CompareKind = ComparePost['kind'];

/** One post, wherever it was read. */
export interface CountedPost {
  text: string | null;
  link: string | null;
  kind: CompareKind;
  /** Null = the account hides its likes. */
  likes: number | null;
  comments: number;
  at: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** A post of yesterday is still collecting likes, so it says nothing about what is usual. */
const SETTLED_DAYS = 2;
/** Posts of one kind, or of one weekday, needed to say something about it. */
const MIN_POSTS = 3;
const MIN_POSTS_FOR_DAY = 12;
/** Three posts in the first two days are not ten posts a week. */
const MIN_COVERED_DAYS = 7;
export const TOP_POSTS = 3;

export function toKind(mediaType: string): CompareKind {
  const format = toPostFormat(mediaType);
  if (format === 'video') return 'reel';
  return format === 'carousel' ? 'carousel' : 'picture';
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** The group with the best middle value. Null when there are not two groups to compare. */
function bestGroup<Key extends string>(posts: readonly { key: Key; score: number }[]): Key | null {
  const groups = new Map<Key, number[]>();
  for (const { key, score } of posts) groups.set(key, [...(groups.get(key) ?? []), score]);
  const ranked = [...groups]
    .filter(([, scores]) => scores.length >= MIN_POSTS)
    .map(([key, scores]) => ({ key, middle: median(scores) ?? 0 }))
    .sort((a, b) => b.middle - a.middle);
  if (ranked.length < 2 || ranked[0].middle === ranked[1].middle) return null;
  return ranked[0].key;
}

/** Of the last COMPARE_DAYS days before the account was read. */
export function inWindow(posts: readonly CountedPost[], readAt: Date): CountedPost[] {
  const from = readAt.getTime() - COMPARE_DAYS * DAY_MS;
  return posts.filter(({ at }) => at.getTime() >= from && at.getTime() <= readAt.getTime());
}

/**
 * Days that the posts really cover. Instagram gives about 50 posts of another account; for one that
 * posts daily that is less than the whole window.
 */
function coveredDays(posts: readonly CountedPost[], readAt: Date): number | null {
  const oldest = Math.min(...posts.map(({ at }) => at.getTime()));
  if (!Number.isFinite(oldest)) return null;
  const days = (readAt.getTime() - oldest) / DAY_MS;
  return Math.min(COMPARE_DAYS, Math.max(MIN_COVERED_DAYS, days));
}

export function countAccount(input: {
  /** All posts that were read, older ones too: they show how far back the reading went. */
  posts: readonly CountedPost[];
  followers: number | null;
  readAt: Date;
  timeZone: string;
}): AccountNumbers {
  const { posts, followers, readAt, timeZone } = input;
  const counted = inWindow(posts, readAt);
  const covered = coveredDays(posts, readAt);
  const share = (kind: CompareKind) =>
    counted.length
      ? round(counted.filter((post) => post.kind === kind).length / counted.length, 3)
      : 0;

  const settledUntil = readAt.getTime() - SETTLED_DAYS * DAY_MS;
  const settled = counted.flatMap(({ kind, likes, comments, at }) =>
    likes === null || at.getTime() > settledUntil ? [] : [{ kind, at, score: likes + comments }]
  );
  const usual = median(settled.map(({ score }) => score));
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' });
  return {
    followers,
    posts: counted.length,
    postsPerWeek: covered === null ? null : round((counted.length / covered) * 7, 1),
    mix: { reel: share('reel'), carousel: share('carousel'), picture: share('picture') },
    usual: usual === null ? null : Math.round(usual),
    usualRate: usual === null || !followers ? null : round((usual / followers) * 100, 2),
    bestKind: bestGroup(settled.map(({ kind, score }) => ({ key: kind, score }))),
    bestDay:
      settled.length < MIN_POSTS_FOR_DAY
        ? null
        : bestGroup(settled.map(({ at, score }) => ({ key: weekday.format(at), score }))),
    hiddenLikes: counted.filter(({ likes }) => likes === null).length,
  };
}

/** Most likes and comments first. A post with hidden likes only when there is no other. */
export function topPosts(posts: readonly CountedPost[], readAt: Date): ComparePost[] {
  const counted = inWindow(posts, readAt);
  const known = counted.filter(({ likes }) => likes !== null);
  return [...(known.length ? known : counted)]
    .sort((a, b) => (b.likes ?? 0) + b.comments - ((a.likes ?? 0) + a.comments))
    .slice(0, TOP_POSTS)
    .map(({ at, ...post }) => ({ ...post, date: at.toISOString() }));
}
