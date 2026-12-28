import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    groupBy: vi.fn().mockResolvedValue([]),
  });
  return {
    prisma: {
      organization: { findUnique: vi.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
      socialIntegration: model(),
      socialInsightDaily: model(),
      socialExternalPost: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { portalAnalyticsService } from './portal-analytics.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

function whereOf(fn: ReturnType<typeof vi.fn>) {
  return (fn.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
}

describe('reach and impressions of a channel', () => {
  it('are empty, not 0, where the platform gives none', async () => {
    const channel = (id: string, providerIdentifier: string) => ({
      id,
      name: id,
      picture: null,
      providerIdentifier,
    });
    db.socialIntegration.findMany.mockResolvedValueOnce([
      channel('ig', 'instagram'),
      channel('fb', 'facebook'),
      channel('yt', 'youtube'),
      channel('pin', 'pinterest'),
    ]);
    // Followers, then reach and impressions.
    db.socialInsightDaily.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { integrationId: 'ig', metric: 'reach', value: 0 },
      { integrationId: 'ig', metric: 'impressions', value: 5 },
      { integrationId: 'yt', metric: 'impressions', value: 60 },
    ]);
    const { channels } = await portalAnalyticsService.get({
      organizationId: 'org-a',
      customerId: 'client-a',
    });
    const numbers = channels.map((row) => [row.name, row.reach30, row.impressions30]);
    expect(numbers).toEqual([
      ['ig', 0, 5],
      ['fb', 0, 0],
      ['yt', null, 60],
      ['pin', null, null],
    ]);
  });
});

describe('portal analytics tenant isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('scopes channels to session org + client', async () => {
    await portalAnalyticsService.get({ organizationId: 'org-a', customerId: 'client-a' });
    expect(whereOf(db.socialIntegration.findMany)).toEqual({
      organizationId: 'org-a',
      customerId: 'client-a',
      deletedAt: null,
    });
  });

  it('does not query posts until channels are scoped', async () => {
    db.socialIntegration.findMany.mockResolvedValueOnce([]);
    await portalAnalyticsService.get({ organizationId: 'org-a', customerId: 'client-a' });
    expect(db.socialExternalPost.findMany).not.toHaveBeenCalled();
  });
});
