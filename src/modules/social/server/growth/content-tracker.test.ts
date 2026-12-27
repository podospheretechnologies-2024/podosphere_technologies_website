import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialPost: { findMany: vi.fn() },
    socialPostBoost: { findMany: vi.fn().mockResolvedValue([]) },
    socialExternalPost: { findMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { contentService } from './records.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const post = (id: string, state: string, releaseId: string | null, integrationId = 'ig') => ({
  id,
  group: id,
  state,
  approvalStep: null,
  publishDate: new Date('2026-12-20T05:00:00.000Z'),
  title: id,
  content: id,
  integrationId,
  releaseId,
  releaseUrl: null,
  integration: { name: 'Insta', providerIdentifier: 'instagram' },
});

describe('content tracker results', () => {
  beforeEach(() => vi.clearAllMocks());

  it('finds the results by channel and by the id that publishing got back', async () => {
    db.socialPost.findMany.mockResolvedValue([
      post('live', 'PUBLISHED', '111'),
      post('other-channel', 'PUBLISHED', '111', 'fb'),
      post('waiting', 'QUEUE', null),
    ]);
    db.socialExternalPost.findMany.mockResolvedValue([
      {
        integrationId: 'ig',
        externalId: '111',
        type: 'REELS',
        reach: 500,
        likes: 40,
        videoViews: 900,
        engagementRate: null,
      },
    ]);

    const rows = await contentService.tracker('org', 'client');
    expect(db.socialExternalPost.findMany.mock.calls[0][0].where).toEqual({
      integrationId: { in: ['ig', 'fb'] },
      externalId: { in: ['111', '111'] },
    });
    expect(rows[0].metrics).toMatchObject({ type: 'REELS', reach: 500, likes: 40, plays: 900 });
    expect(rows[1].metrics).toBeNull();
    expect(rows[2].metrics).toBeNull();
  });
});
