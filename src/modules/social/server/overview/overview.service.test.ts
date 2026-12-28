import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/org-time-zone', () => ({ orgTimeZone: async () => 'Asia/Kolkata' }));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    groupBy: vi.fn().mockResolvedValue([]),
  });
  return {
    prisma: {
      socialPost: model(),
      socialLead: model(),
      socialCustomer: model(),
      socialIntegration: model(),
      adAccount: model(),
      socialInboxThread: model(),
      socialInsightDaily: model(),
      socialSyncState: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { overviewService } from './overview.service';

describe('sync errors on the overview', () => {
  it('leaves out numbers that Meta refused', async () => {
    vi.mocked(prisma.socialIntegration.findMany).mockResolvedValueOnce([{ id: 'ig' }] as never);
    vi.mocked(prisma.socialSyncState.count).mockResolvedValue(2);
    const { syncErrors } = await overviewService.summarize(
      { organizationId: 'org-a', customerIds: 'all' } as never,
      { includeAds: false }
    );
    expect(syncErrors).toBe(2);
    expect(vi.mocked(prisma.socialSyncState.count).mock.calls[0]![0]!.where).toMatchObject({
      organizationId: 'org-a',
      kind: { not: 'insights' },
    });
  });
});

describe('posts on the overview', () => {
  it('counts a post on two channels once', async () => {
    vi.mocked(prisma.socialPost.groupBy)
      .mockResolvedValueOnce([{ group: 'a' }, { group: 'b' }] as never)
      .mockResolvedValueOnce([{ group: 'c' }] as never);
    const home = await overviewService.summarize(
      { organizationId: 'org-a', customerIds: ['client-a'] },
      { includeAds: false }
    );
    expect(home).toMatchObject({ postsDue: 2, drafts: 1 });
    const [due, drafts] = vi.mocked(prisma.socialPost.groupBy).mock.calls.slice(-2);
    const where = { organizationId: 'org-a', customerId: { in: ['client-a'] }, deletedAt: null };
    expect(due![0]).toMatchObject({ by: ['group'], where: { ...where, state: 'QUEUE' } });
    expect(drafts![0]).toMatchObject({ by: ['group'], where: { ...where, state: 'DRAFT' } });
  });
});
