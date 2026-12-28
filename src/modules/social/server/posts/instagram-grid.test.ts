import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findFirst: vi.fn() },
    socialPost: { findMany: vi.fn() },
    socialMedia: { findMany: vi.fn(async () => []) },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { instagramGrid } from './instagram-grid.service';

const scope = { organizationId: 'org', customerIds: ['client-a'] };
const now = new Date('2026-12-28T12:00:00Z');
const file = (part: object = {}) => ({
  id: 'm1',
  url: '/api/social/media/files/a.jpg',
  type: 'image',
  ...part,
});
const post = (id: string, state: string, media: object[], content = 'Hello') => ({
  id,
  group: `g-${id}`,
  state,
  publishDate: now,
  content,
  media,
});
const rows = (list: object[]) =>
  vi.mocked(prisma.socialPost.findMany).mockResolvedValue(list as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.socialIntegration.findFirst).mockResolvedValue({
    id: 'ig',
    name: 'IG',
  } as never);
});

it('asks for posts of this Instagram channel and client, the newest first', async () => {
  rows([]);
  await instagramGrid(scope, 'ig', now);
  const mine = { organizationId: 'org', customerId: { in: ['client-a'] }, deletedAt: null };
  expect(vi.mocked(prisma.socialIntegration.findFirst).mock.calls[0][0]?.where).toEqual({
    ...mine,
    id: 'ig',
    providerIdentifier: 'instagram',
  });
  expect(vi.mocked(prisma.socialPost.findMany).mock.calls[0][0]).toMatchObject({
    where: {
      ...mine,
      integrationId: 'ig',
      parentPostId: null,
      // A draft whose day has passed is not planned any more.
      OR: [
        { state: { in: ['PUBLISHED', 'QUEUE', 'ERROR'] } },
        { state: 'DRAFT', publishDate: { gte: now } },
      ],
    },
    orderBy: [{ publishDate: 'desc' }, { createdAt: 'desc' }],
  });
});

it('finds no channel of another client', async () => {
  vi.mocked(prisma.socialIntegration.findFirst).mockResolvedValue(null);
  await expect(instagramGrid(scope, 'ig-of-b', now)).rejects.toMatchObject({ status: 404 });
  expect(prisma.socialPost.findMany).not.toHaveBeenCalled();
});

it('shows feed posts and reels in their order, but no stories', async () => {
  rows([
    post('plan', 'DRAFT', []),
    post('story', 'QUEUE', [file({ format: 'story' })]),
    post('reel', 'QUEUE', [file({ id: 'v1', type: 'video', format: 'reel', url: '/api/v.mp4' })]),
    // Several files are a carousel in the feed, whatever they were uploaded as.
    post('carousel', 'PUBLISHED', [file({ format: 'story' }), file({ id: 'm2' })]),
  ]);
  const { posts } = await instagramGrid(scope, 'ig', now);
  expect(posts).toMatchObject([
    { group: 'g-plan', state: 'planned', imageUrl: null, videoUrl: null, text: 'Hello' },
    { group: 'g-reel', state: 'scheduled', isReel: true, imageUrl: null, videoUrl: '/api/v.mp4' },
    { group: 'g-carousel', state: 'published', isCarousel: true, imageUrl: file().url },
  ]);
  expect(vi.mocked(prisma.socialMedia.findMany).mock.calls[0][0]?.where).toMatchObject({
    organizationId: 'org',
  });
});

it('marks what failed or waits for a change instead of calling it planned', async () => {
  const draft = (id: string, approvalStep: string | null) => ({
    ...post(id, 'DRAFT', []),
    approvalStep,
  });
  rows([
    draft('new', null),
    draft('waits', 'CLIENT'),
    draft('refused', 'REJECTED'),
    post('broken', 'ERROR', []),
  ]);
  const { posts } = await instagramGrid(scope, 'ig', now);
  expect(posts.map(({ state }) => state)).toEqual(['planned', 'planned', 'change', 'failed']);
});

it('uses the cover of a video and stops after sixty posts', async () => {
  vi.mocked(prisma.socialMedia.findMany).mockResolvedValue([
    { id: 'v1', thumbnail: '/api/cover.jpg' },
  ] as never);
  rows(
    Array.from({ length: 70 }, (_, n) =>
      post(`${n}`, 'PUBLISHED', [file({ id: 'v1', type: 'video', format: 'reel' })])
    )
  );
  const { posts } = await instagramGrid(scope, 'ig', now);
  expect(posts).toHaveLength(60);
  expect(posts[0]).toMatchObject({ imageUrl: '/api/cover.jpg', videoUrl: null });
});
