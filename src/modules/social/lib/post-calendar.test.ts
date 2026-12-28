import { describe, expect, it } from 'vitest';
import { POST_STATUS, postStatus } from '../config/post-status';
import type { ApprovalStep, PostListItem, PostState } from '../types/post';
import { postTitle } from './post-title';
import { draftsToSend } from './send-to-client';

const NOW = new Date('2027-01-05T06:00:00Z');

describe('postStatus', () => {
  it.each<[PostState, ApprovalStep | null, string]>([
    ['draft', null, 'Draft'],
    ['draft', 'INTERNAL', 'With team'],
    ['draft', 'CLIENT', 'With client'],
    ['draft', 'REJECTED', 'Change asked'],
    ['queue', 'APPROVED', 'Approved'],
    ['queue', null, 'Scheduled'],
    ['published', 'APPROVED', 'Published'],
    ['error', 'APPROVED', 'Failed'],
  ])('%s at step %s is "%s"', (state, approvalStep, label) => {
    expect(POST_STATUS[postStatus({ state, approvalStep })].label).toBe(label);
  });
});

describe('postTitle', () => {
  it('gives the first words in one line, or null without text', () => {
    expect(postTitle('Monsoon offers\n\nare live')).toBe('"Monsoon offers are live"');
    expect(postTitle(' \n ')).toBeNull();
    expect(postTitle('<p>Winter sale</p>')).toBe('"Winter sale"');
    const long = postTitle('word '.repeat(40))!;
    expect(long).toMatch(/word…"$/);
    expect(long.length).toBeLessThan(65);
    expect(postTitle('🎉'.repeat(80))).toBe(`"${'🎉'.repeat(60)}…"`);
  });
});

describe('draftsToSend', () => {
  const post = (group: string, extra: Partial<PostListItem> = {}) =>
    ({
      group,
      state: 'draft',
      approvalStep: null,
      customerId: 'client-a',
      publishDate: '2027-01-10T06:00:00.000Z',
      content: 'Hello',
      mediaBrief: null,
      media: [{ id: 'm1', type: 'image' }],
      channel: { providerIdentifier: 'instagram' },
      ...extra,
    }) as PostListItem;

  it('counts each post once and keeps the ones that need work apart', () => {
    const facebook = { providerIdentifier: 'facebook' } as PostListItem['channel'];
    expect(
      draftsToSend(
        [
          post('ok'),
          post('ok', { channel: facebook }),
          post('review', { approvalStep: 'INTERNAL' }),
          post('hold', { content: '[HOLD: price] Hello' }),
          post('no-photo', { media: [] }),
          post('text-only', { media: [], channel: facebook }),
          post('brief', { media: [], channel: facebook, mediaBrief: 'Blue mug' }),
          post('changed', { approvalStep: 'REJECTED' }),
          post('waiting', { approvalStep: 'CLIENT' }),
          post('scheduled', { state: 'queue' }),
          post('past', { publishDate: '2027-01-04T06:00:00.000Z' }),
          post('other', { customerId: 'client-b' }),
        ],
        'client-a',
        NOW
      )
    ).toEqual({
      ready: ['ok', 'review', 'text-only'],
      open: ['hold', 'no-photo', 'brief', 'changed'],
    });
  });
});
