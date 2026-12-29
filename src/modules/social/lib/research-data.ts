import type { AccountNumbers, CompareAccount } from '../types/research';

/* ---------- The box for a competitor ---------- */

export type CompetitorInput =
  | { kind: 'account'; username: string }
  | { kind: 'site'; url: string }
  | { kind: 'unclear'; message: string };

const WHAT_TO_ENTER =
  'Enter the Instagram name with @, for example @brandname, or the website, for example brand.com';
const USERNAME = /^[a-z0-9._]{1,30}$/;
/** Pages of Instagram that belong to no account. */
const NO_ACCOUNT = new Set(['p', 'reel', 'reels', 'tv', 'stories', 'explore', 'share', 'accounts']);
const OTHER_NETWORKS =
  /^(?:[\w-]+\.)*(?:facebook|fb|linkedin|youtube|tiktok|twitter|x|threads|pinterest)\.(?:com|net)$/;

/** "@name" and an address of Instagram are an account, "brand.com" is a website. */
export function readCompetitorInput(value: string): CompetitorInput {
  const typed = value.trim();
  const unclear = (message = WHAT_TO_ENTER): CompetitorInput => ({ kind: 'unclear', message });
  const account = (name: string): CompetitorInput => {
    const username = name.toLowerCase();
    return USERNAME.test(username) ? { kind: 'account', username } : unclear();
  };
  if (typed.startsWith('@')) return account(typed.slice(1));
  // One word without a dot can only be a name.
  if (/^[\w]{1,30}$/.test(typed)) return account(typed);

  const address = /^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  if (/\s/.test(typed) || !URL.canParse(address)) return unclear();
  const url = new URL(address);
  if (!/^https?:$/.test(url.protocol) || !/^[^.]+(\.[^.]+)+$/.test(url.hostname)) return unclear();
  if (/^(?:[\w-]+\.)?(?:instagram\.com|instagr\.am)$/.test(url.hostname)) {
    const [name = ''] = url.pathname.split('/').filter(Boolean);
    return !name || NO_ACCOUNT.has(name.toLowerCase())
      ? unclear('This link shows no account. Enter the @name of the account instead.')
      : account(name);
  }
  if (OTHER_NETWORKS.test(url.hostname)) {
    return unclear('Only Instagram accounts and websites can be added here.');
  }
  return { kind: 'site', url: url.href };
}

/* ---------- The compare table ---------- */

export const KIND_LABELS = { reel: 'Reels', carousel: 'Carousels', picture: 'Pictures' } as const;

const number = (value: number, digits = 0) =>
  value.toLocaleString('en-IN', { maximumFractionDigits: digits });
/** "0.04" of a big account must not read as 0. */
const rate = (value: number) => number(value, value < 1 ? 2 : 1);

export function mixText(mix: AccountNumbers['mix']): string {
  return (Object.keys(KIND_LABELS) as (keyof typeof KIND_LABELS)[])
    .filter((kind) => mix[kind] > 0)
    .sort((a, b) => mix[b] - mix[a])
    .map((kind) => `${KIND_LABELS[kind]} ${Math.round(mix[kind] * 100)}%`)
    .join(', ');
}

export interface CompareRow {
  key: string;
  label: string;
  hint?: string;
  /** Null = not known, with the reason. */
  text: (numbers: AccountNumbers) => string | null;
  /** Said when `text` is null. */
  missing: (numbers: AccountNumbers) => string;
  /** The number to look for the highest of. Left out where more is not better or worse. */
  value?: (numbers: AccountNumbers) => number | null;
}

const NOT_KNOWN = 'Not known';
const noUsual = (numbers: AccountNumbers) =>
  numbers.posts > 0 && numbers.hiddenLikes === numbers.posts ? 'Likes are hidden' : 'No posts yet';

export const COMPARE_ROWS: readonly CompareRow[] = [
  {
    key: 'followers',
    label: 'Followers',
    text: ({ followers }) => (followers === null ? null : number(followers)),
    missing: () => NOT_KNOWN,
    value: ({ followers }) => followers,
  },
  {
    key: 'week',
    label: 'Posts a week',
    text: ({ postsPerWeek }) => (postsPerWeek === null ? null : number(postsPerWeek, 1)),
    missing: () => NOT_KNOWN,
    value: ({ postsPerWeek }) => postsPerWeek,
  },
  {
    key: 'mix',
    label: 'What they post',
    text: ({ mix }) => mixText(mix) || null,
    missing: () => 'No posts yet',
  },
  {
    key: 'usual',
    label: 'Likes and comments',
    hint: 'on a usual post',
    text: ({ usual }) => (usual === null ? null : number(usual)),
    missing: noUsual,
    value: ({ usual }) => usual,
  },
  {
    key: 'rate',
    label: 'For every 100 followers',
    hint: 'likes and comments on a usual post',
    text: ({ usualRate }) => (usualRate === null ? null : rate(usualRate)),
    missing: (numbers) => (numbers.usual === null ? noUsual(numbers) : NOT_KNOWN),
    value: ({ usualRate }) => usualRate,
  },
  {
    key: 'kind',
    label: 'Works best',
    text: ({ bestKind }) => (bestKind ? KIND_LABELS[bestKind] : null),
    missing: () => 'Too few to say',
  },
  {
    key: 'day',
    label: 'Best day',
    text: ({ bestDay }) => bestDay,
    missing: () => 'Too few to say',
  },
];

/** The account with the highest value of a row. Null when it is shared or there is nobody else. */
export function highestIn(row: CompareRow, accounts: readonly CompareAccount[]): string | null {
  const values = accounts.flatMap(({ id, numbers }) => {
    const value = numbers && row.value ? row.value(numbers) : null;
    return value === null ? [] : [{ id, value }];
  });
  if (values.length < 2) return null;
  const highest = Math.max(...values.map(({ value }) => value));
  const holders = values.filter(({ value }) => value === highest);
  return holders.length === 1 ? holders[0].id : null;
}

export function hiddenLikesText({ hiddenLikes = 0, posts }: AccountNumbers): string | null {
  if (hiddenLikes === 0) return null;
  return hiddenLikes === posts
    ? 'This account hides its likes.'
    : `Likes are hidden on ${hiddenLikes} of ${posts} posts. Those are left out.`;
}

/* ---------- Files ---------- */

/** "12,300 characters, about 5 pages" */
export function lengthText(characters: number): string {
  const pages = Math.round(characters / 2400);
  const size = `${number(characters)} ${characters === 1 ? 'character' : 'characters'}`;
  return pages > 1 ? `${size}, about ${pages} pages` : size;
}
