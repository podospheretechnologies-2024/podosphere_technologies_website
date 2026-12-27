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
    const copy = copyOfPost(original, NOW);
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
      copyOfPost({ ...original, publishDate }, NOW).publishDate;
    expect(dateOf(at('2027-01-08'))).toBe(at('2027-01-09'));
    expect(dateOf(at('2026-12-01'))).toBe(at('2027-01-05'));
    expect(dateOf(at('2026-12-01', '18:00'))).toBe(at('2027-01-04', '18:00'));
  });
});
