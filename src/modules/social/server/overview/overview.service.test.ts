import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/org-time-zone', () => ({ orgTimeZone: async () => 'Asia/Kolkata' }));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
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
