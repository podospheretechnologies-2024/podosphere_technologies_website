import { describe, expect, it } from 'vitest';
import { countAccount, topPosts, toKind, type CountedPost } from './compare.numbers';

const READ = new Date('2026-12-20T20:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const post = (daysAgo: number, over: Partial<CountedPost> = {}): CountedPost => ({
  text: null,
  link: null,
  kind: 'picture',
  likes: 10,
  comments: 0,
  at: new Date(READ.getTime() - daysAgo * DAY),
  ...over,
});
const count = (posts: CountedPost[], over = {}) =>
  countAccount({ posts, followers: 1000, readAt: READ, timeZone: 'Asia/Kolkata', ...over });

describe('countAccount', () => {
  it('works posts a week out from the days the posts cover', () => {
    // 50 posts in 25 days, the rest was not given.
    const daily = Array.from({ length: 50 }, (_, index) => post((index + 1) / 2));
    expect(count(daily).postsPerWeek).toBe(14);
    // An older post shows that the whole window was read.
    expect(count([post(10), post(20), post(200)])).toMatchObject({ posts: 2, postsPerWeek: 0.2 });
    // Three posts in two days are not ten a week.
    expect(count([post(0.5), post(1), post(2)]).postsPerWeek).toBe(3);
    expect(count([])).toMatchObject({ posts: 0, postsPerWeek: null, usual: null });
  });

  it('takes the middle value, without posts that are younger than 2 days', () => {
    const posts = [
      post(1, { likes: 9000 }),
      post(5, { likes: 10, comments: 2 }),
      post(6, { likes: 20 }),
      post(7, { likes: 500 }),
    ];
    expect(count(posts)).toMatchObject({ posts: 4, usual: 20, usualRate: 2 });
    expect(count(posts, { followers: null }).usualRate).toBeNull();
    expect(count(posts, { followers: 0 }).usualRate).toBeNull();
  });

  it('leaves hidden likes out and counts them', () => {
    const posts = [post(5, { likes: null, comments: 3 }), post(6, { likes: 30 })];
    expect(count(posts)).toMatchObject({ usual: 30, hiddenLikes: 1, posts: 2 });
    expect(count([post(5, { likes: null })])).toMatchObject({ usual: null, usualRate: null });
  });

  it('names a best kind only when two kinds have 3 posts', () => {
    const reels = [3, 4, 5].map((day) => post(day, { kind: 'reel', likes: 50 }));
    const pictures = [6, 7, 8].map((day) => post(day));
    const carousels = [9, 10].map((day) => post(day, { kind: 'carousel', likes: 900 }));
    expect(count([...reels, ...pictures, ...carousels])).toMatchObject({
      bestKind: 'reel',
      mix: { reel: 0.375, picture: 0.375, carousel: 0.25 },
    });
    expect(count([...reels, ...carousels]).bestKind).toBeNull();
  });

  it('names a best day from 12 posts on, in the time zone of the workspace', () => {
    // 20:00 UTC on a Sunday is Monday in India.
    const weeks = Array.from({ length: 6 }, (_, index) => index * 7 + 7);
    const posts = [
      ...weeks.map((day) => post(day, { likes: 80 })),
      ...weeks.map((day) => post(day + 2, { likes: 10 })),
    ];
    expect(count(posts).bestDay).toBe('Monday');
    expect(count(posts, { timeZone: 'UTC' }).bestDay).toBe('Sunday');
    expect(count(posts.slice(1)).bestDay).toBeNull();
  });
});

describe('topPosts', () => {
  it('gives the three best of the window, hidden likes only when there is nothing else', () => {
    const posts = [
      post(3, { text: 'c', likes: 5 }),
      post(4, { text: 'a', likes: 50 }),
      post(5, { text: 'b', likes: 20, comments: 10 }),
      post(6, { text: 'd', likes: 1 }),
      post(7, { text: 'hidden', likes: null, comments: 400 }),
      post(120, { text: 'old', likes: 9999 }),
    ];
    expect(topPosts(posts, READ).map(({ text }) => text)).toEqual(['a', 'b', 'c']);
    expect(topPosts([posts[4]], READ)).toMatchObject([{ text: 'hidden', likes: null }]);
  });
});

describe('toKind', () => {
  it('reads what the two sources call a post', () => {
    expect(['VIDEO', 'reel', 'REELS'].map(toKind)).toEqual(['reel', 'reel', 'reel']);
    expect(toKind('carousel_album')).toBe('carousel');
    expect(toKind('IMAGE')).toBe('picture');
  });
});
