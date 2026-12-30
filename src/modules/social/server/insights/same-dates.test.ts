import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../google-ads/google-ads.service', () => ({
  googleAdsService: { overview: vi.fn().mockRejectedValue(new Error('not in this test')) },
}));
vi.mock('../growth/shopify.service', () => ({
  shopifyService: { get: vi.fn().mockResolvedValue({ connected: true, currency: 'INR' }) },
}));
vi.mock('../growth/ga4.service', () => ({
  ga4Service: { website: vi.fn().mockResolvedValue({ property: null, snapshot: null }) },
}));
vi.mock('../analytics/analytics.service', () => ({
  analyticsService: {
    summary: vi.fn().mockResolvedValue({ totals: {}, successRate: null, channels: [], posts: [] }),
  },
}));
vi.mock('../inbox/inbox.service', () => ({
  inboxService: { listLeads: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../portal/portal-tabs.service', () => ({
  portalTabsService: {
    getClientFlags: vi.fn().mockResolvedValue({ hasAds: true, portalTabs: null }),
  },
}));
vi.mock('@/shared/lib/prisma', () => {
  const models = new Map<PropertyKey, Record<string, ReturnType<typeof vi.fn>>>();
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    count: vi.fn().mockResolvedValue(0),
    groupBy: vi.fn().mockResolvedValue([]),
    aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
  });
  return {
    prisma: new Proxy(
      {},
      {
        get(_target, name) {
          if (!models.has(name)) models.set(name, model());
          return models.get(name);
        },
      }
    ),
  };
});

import { prisma } from '@/shared/lib/prisma';
import { gatherClientAgentContext } from '../ai/agent/tools';
import { analyticsService } from '../analytics/analytics.service';
import { overviewService } from '../overview/overview.service';
import { resolveRange } from '../growth/growth.service';
import { portalAdsService } from '../portal/portal-ads.service';
import { portalAnalyticsService } from '../portal/portal-analytics.service';
import { portalGrowthService } from '../portal/portal-growth.service';
import { portalOverviewService } from '../portal/portal-overview.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const SESSION = { organizationId: 'org', customerId: 'client' };
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const THIRTY = { gte: day('2026-12-03'), lte: day('2027-01-01') };
const JANUARY = { gte: day('2027-01-01'), lte: day('2027-01-01') };

/** The `date` filter of every ad query that a page made. */
const adDates = () =>
  [...db.adInsightDaily.aggregate.mock.calls, ...db.adInsightDaily.groupBy.mock.calls].map(
    ([args]) => args.where.date
  );

describe('the last 30 days are the same days on every page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    // 1 January, 01:00 in India; still 31 December in UTC.
    vi.setSystemTime(new Date('2026-12-31T19:30:00.000Z'));
    db.adAccount.findMany.mockResolvedValue([{ id: 'acc', name: 'Ads', currency: 'INR' }]);
    db.socialIntegration.findMany.mockResolvedValue([{ id: 'ig', name: 'Insta' }]);
  });
  afterEach(() => vi.useRealTimers());

  it('All insights and the Growth desk', async () => {
    const range = await resolveRange('org', 'client', '30d', null, null, 'Asia/Kolkata');
    expect(range).toMatchObject({ from: '2026-12-03', to: '2027-01-01' });
  });

  it('Home', async () => {
    const home = await overviewService.summarize(
      { organizationId: 'org', customerIds: 'all' },
      { includeAds: true }
    );
    expect(home.range).toEqual({ from: '2026-12-03', to: '2027-01-01' });
    expect(adDates()).toEqual([THIRTY]);
    expect(db.socialLead.count.mock.calls[0][0].where.createdAt).toEqual({
      gte: new Date('2026-12-02T18:30:00.000Z'),
      lt: new Date('2027-01-01T18:30:00.000Z'),
    });
  });

  it('client portal Overview, with a month that starts on the 1st', async () => {
    db.socialShopifyStore.findFirst.mockResolvedValueOnce({ id: 'shop', currency: 'INR' });
    const portal = await portalOverviewService.get(SESSION);
    expect(portal.range).toEqual({ from: '2026-12-03', to: '2027-01-01' });
    expect(adDates()).toEqual([THIRTY, JANUARY]);
    expect(db.shopifyDailyMetric.aggregate.mock.calls[0][0].where.date).toEqual(JANUARY);
  });

  it('client portal Ads', async () => {
    db.socialSyncState.findMany.mockResolvedValueOnce([{ adAccountId: 'acc' }]);
    const ads = await portalAdsService.summary(SESSION);
    expect(ads).toMatchObject({ since: '2026-12-03', until: '2027-01-01' });
    expect(adDates()).toEqual([THIRTY, THIRTY]);
  });

  it('client portal Growth, for 30 days and this month', async () => {
    const growth = await portalGrowthService.overview(SESSION);
    expect(growth.hero).toMatchObject({ since: '2026-12-03', until: '2027-01-01' });
    expect(adDates()).toEqual([THIRTY, THIRTY, THIRTY]);
    const month = await portalGrowthService.overview(SESSION, { preset: 'month' });
    expect(month.hero).toMatchObject({ since: '2027-01-01', until: '2027-01-01' });
  });

  it('client portal Analytics', async () => {
    const analytics = await portalAnalyticsService.get(SESSION);
    expect(analytics).toMatchObject({ since: '2026-12-03', until: '2027-01-01' });
    const daily = db.socialInsightDaily.findMany.mock.calls.map(([args]) => args.where.date);
    expect(daily).toContainEqual(THIRTY);
  });
  it('the AI assistant', async () => {
    const context = await gatherClientAgentContext(
      { organizationId: 'org', customerIds: ['client'] },
      { forClient: false }
    );
    expect(vi.mocked(analyticsService.summary).mock.calls[0][1]).toEqual({
      startDate: '2026-12-02T18:30:00.000Z',
      endDate: '2027-01-01T18:30:00.000Z',
    });
    expect(JSON.parse(context).analyticsLast30Days).toMatchObject({
      from: '2026-12-03',
      to: '2027-01-01',
    });
  });
});

describe('Lifetime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-31T19:30:00.000Z'));
    db.adAccount.findMany.mockResolvedValue([{ id: 'acc' }]);
  });
  afterEach(() => vi.useRealTimers());
  const life = () => resolveRange('org', 'client', 'life', null, null, 'Asia/Kolkata');

  it('starts on the first saved day of the store, the ads or the website', async () => {
    db.shopifyDailyMetric.findFirst.mockResolvedValueOnce({ date: day('2026-10-10') });
    db.adInsightDaily.findFirst.mockResolvedValueOnce({ date: day('2026-09-05') });
    db.ga4DailyMetric.findFirst.mockResolvedValueOnce({ date: day('2026-08-01') });
    expect(await life()).toMatchObject({ from: '2026-08-01', to: '2027-01-01' });
    expect(db.ga4DailyMetric.findFirst.mock.calls[0][0].where).toEqual({
      organizationId: 'org',
      customerId: 'client',
    });
  });

  it('shows at most 400 days', async () => {
    db.ga4DailyMetric.findFirst.mockResolvedValueOnce({ date: day('2024-01-01') });
    expect(await life()).toMatchObject({ from: '2025-11-28', to: '2027-01-01' });
  });
});
