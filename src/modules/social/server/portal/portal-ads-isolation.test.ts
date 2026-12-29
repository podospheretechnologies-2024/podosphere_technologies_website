import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../google-ads/google-ads.service', () => ({
  googleAdsService: { overview: vi.fn().mockRejectedValue(new Error('skip')) },
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
    groupBy: vi.fn().mockResolvedValue([]),
  });
  return {
    prisma: {
      organization: { findUnique: vi.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
      socialCustomer: model(),
      adAccount: model(),
      socialGoogleAdsAccount: model(),
      adInsightDaily: model(),
      adEntity: model(),
      socialSyncState: model(),
      socialSavedAnswer: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { googleAdsService } from '../google-ads/google-ads.service';
import { portalAdsService } from './portal-ads.service';

const ORG = 'org-a';
const CLIENT_A = 'client-a';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

function whereOf(fn: ReturnType<typeof vi.fn>) {
  return (fn.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
}

describe('portal ads tenant isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Every account asked for was read to the end once.
    db.socialSyncState.findMany.mockImplementation(async ({ where }) =>
      where.adAccountId.in.map((adAccountId: string) => ({ adAccountId }))
    );
  });

  it('loads Meta and Google ad accounts only for session org + client', async () => {
    await portalAdsService.summary({ organizationId: ORG, customerId: CLIENT_A });

    expect(whereOf(db.adAccount.findMany)).toEqual({
      organizationId: ORG,
      customerId: CLIENT_A,
      isAgencyAccount: false,
    });
    expect(whereOf(db.socialGoogleAdsAccount.findMany)).toEqual({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
  });

  it('never queries insights until accounts are scoped to this client', async () => {
    db.adAccount.findMany.mockResolvedValueOnce([]);
    await portalAdsService.summary({ organizationId: ORG, customerId: CLIENT_A });
    expect(db.adInsightDaily.aggregate).not.toHaveBeenCalled();
    expect(db.adInsightDaily.groupBy).not.toHaveBeenCalled();
  });

  it("aggregates insights only for this client's ad account ids", async () => {
    db.adAccount.findMany.mockResolvedValueOnce([
      { id: 'acc-a', name: 'Brand Meta', currency: 'INR' },
    ]);
    db.adInsightDaily.groupBy.mockResolvedValue([]);

    await portalAdsService.summary({ organizationId: ORG, customerId: CLIENT_A });

    expect(db.adInsightDaily.groupBy.mock.calls).toHaveLength(2);
    for (const [args] of db.adInsightDaily.groupBy.mock.calls) {
      expect(args.where).toMatchObject({ adAccountId: { in: ['acc-a'] }, level: 'campaign' });
    }
  });

  it('keeps one amount per currency instead of adding rupees to dollars', async () => {
    db.adAccount.findMany.mockResolvedValueOnce([
      { id: 'acc-a', name: 'India', currency: 'INR' },
      { id: 'acc-us', name: 'US', currency: 'USD' },
    ]);
    const row = (adAccountId: string, entityId: string, spend: number) => ({
      adAccountId,
      entityId,
      _sum: { spend, impressions: BigInt(10), clicks: 1, leads: 2, purchases: 0 },
    });
    db.adInsightDaily.groupBy.mockResolvedValue([
      row('acc-a', 'c1', 1000),
      row('acc-us', 'c2', 30),
    ]);
    const { meta } = await portalAdsService.summary(
      { organizationId: ORG, customerId: CLIENT_A },
      { showSpend: true }
    );
    expect(meta).toMatchObject({ spend: null, costPerLead: null, leads: 4, impressions: 20 });
    expect(meta.spendParts).toEqual([
      { currency: 'INR', amount: 1000 },
      { currency: 'USD', amount: 30 },
    ]);
    expect(meta.campaigns.map((c) => c.currency)).toEqual(['INR', 'USD']);
  });

  it('tells the purchases of a campaign apart from its leads', async () => {
    db.adAccount.findMany.mockResolvedValueOnce([{ id: 'acc-a', name: 'A', currency: 'INR' }]);
    db.adInsightDaily.groupBy.mockResolvedValue([
      { adAccountId: 'acc-a', entityId: 'c1', _sum: { spend: 9, leads: 0, purchases: 60 } },
    ]);
    const { meta } = await portalAdsService.summary({ organizationId: ORG, customerId: CLIENT_A });
    expect(meta.campaigns[0]).toMatchObject({ leads: 0, purchases: 60 });
  });

  it('has no number, not zero, for an account whose first read stopped halfway', async () => {
    const tried = new Date('2026-12-03T04:00:00.000Z');
    const accounts = [
      { id: 'half', name: 'A', currency: 'INR', status: 1 },
      { id: 'read', name: 'B', currency: 'USD', status: 1 },
    ];
    db.socialSyncState.findMany.mockResolvedValue([]);
    db.adInsightDaily.findFirst.mockResolvedValue(null);
    const summary = async (count: number, answers: object[]) => {
      db.adAccount.findMany.mockResolvedValueOnce(accounts.slice(0, count));
      db.socialSavedAnswer.findMany.mockResolvedValueOnce(answers);
      db.adInsightDaily.groupBy.mockClear();
      db.adInsightDaily.groupBy.mockResolvedValue([
        { adAccountId: 'read', entityId: 'c', _sum: { spend: 9, clicks: 3, impressions: 5 } },
      ]);
      return (
        await portalAdsService.summary(
          { organizationId: ORG, customerId: CLIENT_A },
          { showSpend: true }
        )
      ).meta;
    };
    const half = { accountId: 'half', readAt: null, createdAt: tried };
    expect(await summary(1, [half])).toMatchObject({
      spend: null,
      impressions: null,
      clicks: null,
      leads: null,
      incomplete: true,
    });
    expect(db.adInsightDaily.groupBy).not.toHaveBeenCalled();
    // Only rows from before the first try count.
    expect(whereOf(db.adInsightDaily.findFirst)).toEqual({
      adAccountId: 'half',
      fetchedAt: { lt: tried },
    });

    const both = await summary(2, [half, { accountId: 'read', readAt: tried, createdAt: tried }]);
    expect(both).toMatchObject({ clicks: 3, incomplete: true });
    expect(both.spendParts).toEqual([{ currency: 'USD', amount: 9 }]);

    db.adInsightDaily.findFirst.mockResolvedValue({ date: tried });
    expect(await summary(1, [half])).toMatchObject({ clicks: 3, incomplete: false });
  });

  it('has no number, not zero, when Google does not answer', async () => {
    db.socialGoogleAdsAccount.findMany.mockResolvedValueOnce([
      { name: 'G', currency: 'INR', googleCustomerId: '1' },
    ]);
    const { google } = await portalAdsService.summary({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
    expect(google).toMatchObject({
      spend: null,
      impressions: null,
      clicks: null,
      conversions: null,
    });
  });

  it('never shows a client what the API of Google said, only when it was read', async () => {
    const overview = vi.mocked(googleAdsService.overview);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const accounts = [{ name: 'G', currency: 'INR', googleCustomerId: '1' }];
    const summary = () => {
      db.socialGoogleAdsAccount.findMany.mockResolvedValueOnce(accounts);
      return portalAdsService.summary({ organizationId: ORG, customerId: CLIENT_A });
    };
    overview.mockRejectedValueOnce(new Error('Google Ads: The caller does not have permission'));
    const { google: failed } = await summary();
    expect(failed).toMatchObject({
      error: 'The Google Ads numbers are not here right now.',
      readAt: null,
    });

    const readAt = '2026-12-01T06:00:00.000Z';
    const totals = { spend: 5, impressions: 10, clicks: 2, leads: 1 };
    const page = { totals, campaigns: [], savedFrom: null, readAt, notice: 'Google Ads: refused' };
    overview.mockResolvedValueOnce(page as never);
    const { google } = await summary();
    expect(google).toMatchObject({ clicks: 2, error: null, readAt });
    expect(JSON.stringify(google)).not.toContain('refused');

    // A part of the 30 days would look like all of them.
    overview.mockResolvedValueOnce({ ...page, savedFrom: '2026-11-28' } as never);
    expect((await summary()).google).toMatchObject({ clicks: null, conversions: null });
    warn.mockRestore();
  });
});
