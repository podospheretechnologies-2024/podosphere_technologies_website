import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: { socialPost: { findMany: vi.fn() } } }));
vi.mock('../ai/claude.client', () => ({ brandInstructions: vi.fn() }));
vi.mock('../ai/post-helper.service', () => ({ textKey: (text: string) => text.trim() }));
vi.mock('../ai/weekly-plan.context', () => ({ loadPublishedCaptions: vi.fn() }));
vi.mock('../integrations/core/integration.registry', () => ({
  integrationRegistry: {
    get: (id: string) =>
      ({
        instagram: { name: 'Instagram', maxLength: () => 2200 },
        x: { name: 'X', maxLength: () => 280 },
      })[id],
  },
}));

import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { MadePost } from '../../types/ai-team';
import { currentMade, loadTeamPosts, reviewSubject, type TeamPost } from './team-posts';

const findMany = vi.mocked(prisma.socialPost.findMany) as unknown as ReturnType<typeof vi.fn>;
const TENANT = { organizationId: 'org-1', customerId: 'client-1' };

const rowOf = (part: Record<string, unknown> = {}) => ({
  group: 'g1',
  content: 'Silk care tips\n\n#Silk #Care',
  description: null,
  media: [],
  publishDate: new Date('2027-01-05T06:00:00Z'),
  state: 'DRAFT',
  approvalStep: 'NONE',
  integration: { name: 'Silkhouse', providerIdentifier: 'instagram' },
  ...part,
});

/** `shared`: groups that also go to channels of another client. */
async function load(rows: ReturnType<typeof rowOf>[], shared: string[] = []): Promise<TeamPost[]> {
  findMany.mockResolvedValueOnce(rows);
  findMany.mockResolvedValueOnce(shared.map((group) => ({ group })));
  return loadTeamPosts(TENANT, {});
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-28T06:00:00Z') });
  findMany.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('loadTeamPosts', () => {
  it('leaves a coming draft open for the team, also when the client wants a change', async () => {
    const [post, asked] = await load([rowOf(), rowOf({ group: 'g2', approvalStep: 'REJECTED' })]);
    expect(asked.locked).toBeNull();
    expect(post).toMatchObject({
      title: '"Silk care tips #Silk #Care"',
      locked: null,
      brief: null,
    });
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['published', { state: 'PUBLISHED' }, 'It is published.'],
    ['scheduled', { state: 'QUEUE' }, 'It is scheduled, so it stays as it is.'],
    ['failed', { state: 'ERROR' }, 'Publishing failed. Open it on the calendar.'],
    ['at the client', { approvalStep: 'CLIENT' }, 'It is with the client now.'],
    ['approved', { approvalStep: 'APPROVED' }, 'It is approved, so it stays as it is.'],
    ['on hold', { content: ' [HOLD: price?] Silk' }, 'Finish the [HOLD] part first.'],
    [
      'from the past',
      { publishDate: new Date('2026-12-27T06:00:00Z') },
      'Its date is over. Pick a new date first.',
    ],
  ])('locks a post that is %s and says why', async (_, part, reason) => {
    const [post] = await load([rowOf(part)]);
    expect(post.locked).toBe(reason);
  });

  it('locks a post that also goes to another client, and no other', async () => {
    const posts = await load([rowOf(), rowOf({ group: 'g2' })], ['g2']);
    expect(posts.map((post) => post.locked)).toEqual([
      null,
      'It also goes to channels of another client.',
    ]);
  });

  it('locks the whole post when one of its channels is out already or on hold', async () => {
    const [published] = await load([rowOf(), rowOf({ state: 'PUBLISHED' })]);
    expect(published.locked).toBe('It is published.');
    const [held] = await load([rowOf(), rowOf({ content: '[HOLD] X' })]);
    expect(held.locked).toBe('Finish the [HOLD] part first.');
  });

  it('is one post for all channels, with the limit of the strictest', async () => {
    const x = { name: 'Silkhouse', providerIdentifier: 'x' };
    const posts = await load([
      rowOf(),
      rowOf({ integration: x, description: 'Carousel: 6 slides' }),
      rowOf(),
    ]);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      channels: ['Instagram', 'X'],
      maxLength: 280,
      brief: 'Carousel: 6 slides',
    });
  });

  it('asks only for posts of this client', async () => {
    findMany.mockResolvedValueOnce([]);
    // A caller cannot reach another client through its own filter.
    expect(await loadTeamPosts(TENANT, { customerId: 'client-2' })).toEqual([]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toMatchObject({ ...TENANT, deletedAt: null });
  });
});

const made: MadePost = {
  format: 'carousel',
  look: 'brand',
  slides: [],
  reel: null,
  caption: 'Made caption',
  hashtags: ['#Made'],
  altTexts: [],
  leftOut: [],
};

describe('what the reviewer looks at', () => {
  const media = [
    { id: 'm1', type: 'image' },
    { id: 'm2', type: 'video' },
  ];

  it('is the made version, or else the post with its pictures', async () => {
    const [post] = await load([rowOf({ media })]);
    expect(reviewSubject(post, made)).toEqual({
      caption: 'Made caption',
      hashtags: ['#Made'],
      made,
      pictures: 0,
    });
    expect(reviewSubject(post, null)).toEqual({
      caption: 'Silk care tips',
      hashtags: ['#Silk', '#Care'],
      made: null,
      pictures: 1,
    });
  });

  it('is no longer the made version when the post was changed after it was used', async () => {
    const [post] = await load([rowOf()]);
    const job = {
      status: 'ACCEPTED',
      textKey: post.content,
      output: made as unknown as Prisma.JsonValue,
    };
    expect(currentMade(post, job)).toEqual(made);
    expect(currentMade(post, { ...job, textKey: 'other text' })).toBeNull();
    expect(currentMade(post, { ...job, status: 'FAILED' })).toBeNull();
    expect(currentMade(post, undefined)).toBeNull();
  });
});
