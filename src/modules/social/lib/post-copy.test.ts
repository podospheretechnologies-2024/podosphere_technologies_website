import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import type { PostGroup } from '../types/post';
import { copyOfPost } from './post-copy';

const at = (day: string, time = '10:30') => dayjs(`${day}T${time}:00`).toISOString();
const NOW = new Date(at('2027-01-04', '12:00'));

const original: PostGroup = {
  group: 'g1',
  state: 'queue',
  approvalStep: 'APPROVED',
  agreed: true,
  publishDate: at('2027-01-08'),
  tags: [{ id: 't1', name: 'Sale', color: '#ff0000' }],
  recurrence: { rule: 'weekly', until: null, maxRuns: null, evergreen: false, runCount: 3 },
  clientNotes: [{ at: at('2027-01-02'), text: 'Nice' }],
  posts: [
    {
      channel: {
        id: 'ig',
        name: 'Shop',
        picture: null,
        providerIdentifier: 'instagram',
        providerName: 'Instagram',
      },
      firstComment: '#winter',
      values: [
        {
          content: 'Winter sale',
          media: [{ id: 'm', url: '/m.jpg', type: 'image', alt: null }],
          delay: 0,
        },
        { content: 'Second part', media: [], delay: 5 },
      ],
    },
  ],
};

describe('copyOfPost', () => {
  it('takes the channels, texts, media, first comment and tags', () => {
    const before = structuredClone(original);
    const copy = copyOfPost(original, NOW);
    expect(original).toEqual(before);
    expect(copy.posts).toEqual(original.posts);
    expect(copy.tags).toEqual(original.tags);
  });

  it.each(['queue', 'published', 'error'] as const)('is a fresh draft of a %s post', (state) => {
    expect(copyOfPost({ ...original, state }, NOW)).toMatchObject({
      group: '',
      state: 'draft',
      approvalStep: null,
      agreed: false,
      clientNotes: [],
      recurrence: null,
    });
  });

  it('never lands on the time slot of the original or in the past', () => {
    const dateOf = (publishDate: string) =>
      copyOfPost({ ...original, recurrence: null, publishDate }, NOW).publishDate;
    expect(dateOf(at('2027-01-08'))).toBe(at('2027-01-09'));
    expect(dateOf(at('2026-12-01'))).toBe(at('2027-01-05'));
    expect(dateOf(at('2026-12-01', '18:00'))).toBe(at('2027-01-04', '18:00'));
  });

  it.each(['daily', 'weekly', 'monthly'] as const)(
    'leaves the date open for a post that repeats %s',
    (rule) => {
      const recurrence = { ...original.recurrence!, rule };
      expect(copyOfPost({ ...original, recurrence }, NOW).publishDate).toBe('');
    }
  );

  // The series moves on to its next run, so an earlier run no longer says that it repeats.
  it.each(['published', 'error'] as const)('leaves the date open for a %s post', (state) => {
    const earlierRun = { ...original, state, recurrence: null, publishDate: at('2027-01-03') };
    expect(copyOfPost(earlierRun, NOW).publishDate).toBe('');
  });
});

it('keeps the channel options in the copy', () => {
  const options = { instagram: { collaborators: ['asha'], trial: 'MANUAL' as const } };
  const posts = original.posts.map((post) => ({ ...post, options }));
  expect(copyOfPost({ ...original, posts }, NOW).posts[0].options).toEqual(options);
});
