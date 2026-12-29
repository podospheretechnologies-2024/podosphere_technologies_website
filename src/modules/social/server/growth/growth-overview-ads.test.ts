import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/org-time-zone', () => ({ orgTimeZone: async () => 'Asia/Kolkata' }));
vi.mock('./shopify.service', () => ({
  shopifyService: { get: async () => ({ connected: true, currency: 'INR' }) },
}));
vi.mock('../google-ads/google-ads.service', () => ({ googleAdsService: { overview: vi.fn() } }));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    groupBy: vi.fn().mockResolvedValue([]),
  });
  const models: Record<string, ReturnType<typeof model>> = {};
  return { prisma: new Proxy(models, { get: (all, key: string) => (all[key] ??= model()) }) };
});

import { prisma } from '@/shared/lib/prisma';
import { googleAdsService } from '../google-ads/google-ads.service';
import { clientsSummary, overview } from './growth.service';
import { sessionsInRange } from './growth-metrics';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const dec = (value: number) => ({ toNumber: () => value });
const GC = {
  scope: { organizationId: 'org', customerIds: ['c'] },
  organizationId: 'org',
  customerId: 'c',
  customerName: 'C',
};
const DAY = { preset: 'custom', from: '2026-12-01', to: '2026-12-01' };
const date = new Date('2026-12-01T00:00:00Z');

function accounts(list: { id: string; currency: string }[], spend: number[]) {
  db.adAccount.findMany.mockResolvedValue(list.map((a) => ({ ...a, customerId: 'c' })));
  const sum = (value: number) => ({
    spend: dec(value),
    purchases: 1,
    purchaseValue: dec(value * 2),
    clicks: 1,
    impressions: BigInt(10),
    addToCart: 0,
    leads: 1,
  });
  db.adInsightDaily.groupBy.mockImplementation(async ({ by }: { by: string[] }) =>
    by[0] === 'date'
      ? [{ date, _sum: sum(spend.reduce((a, b) => a + b, 0)) }]
      : list.map((a, i) => ({ adAccountId: a.id, entityId: `c-${a.id}`, _sum: sum(spend[i]) }))
  );
}

describe('ad money on the Growth desk', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.shopifyDailyMetric.findMany.mockResolvedValue([
      { date, orders: 2, sales: dec(3000), sessions: 50, addToCart: 1 },
    ]);
  });

  it('adds up accounts of one currency, without the accounts of the agency', async () => {
    accounts([{ id: 'a', currency: 'INR' }], [1000]);
    const desk = await overview(GC, DAY);
    expect(db.adAccount.findMany.mock.calls[0][0].where).toMatchObject({ isAgencyAccount: false });
    expect(desk).toMatchObject({ adCurrency: 'INR', totals: { spend: 1000, metaSpend: 1000 } });
    expect(desk.totals.roas).toBe(3);
  });

  it('starts the ROAS on the first day with both sales and ads', async () => {
    accounts([{ id: 'a', currency: 'INR' }], [1000]);
    db.shopifyDailyMetric.findMany.mockResolvedValue(
      ['2026-11-30', '2026-12-01'].map((day) => ({
        date: new Date(`${day}T00:00:00Z`),
        orders: 2,
        sales: dec(3000),
      }))
    );
    db.shopifyDailyMetric.findFirst.mockResolvedValueOnce({ date: new Date('2026-11-30') });
    db.adInsightDaily.findFirst.mockResolvedValueOnce({ date });
    const { totals } = await overview(GC, { ...DAY, from: '2026-11-30' });
    expect(totals).toMatchObject({ sales: 6000, spend: 1000, roas: 3, roasFrom: '2026-12-01' });
  });

  it('shows two currencies side by side, with no total and no ROAS', async () => {
    accounts(
      [
        { id: 'a', currency: 'INR' },
        { id: 'b', currency: 'USD' },
      ],
      [1000, 30]
    );
    const desk = await overview(GC, DAY);
    expect(desk.adCurrency).toBeNull();
    expect(desk.totals).toMatchObject({ spend: null, metaSpend: null, roas: null, metaLeads: 1 });
    expect(desk.totals.spendParts).toEqual([
      { currency: 'INR', amount: 1000 },
      { currency: 'USD', amount: 30 },
    ]);
    expect(desk.campaigns.map((c) => c.currency)).toEqual(['INR', 'USD']);
  });

  it('gives no ROAS when sales and spend are in different currencies', async () => {
    accounts([{ id: 'b', currency: 'USD' }], [30]);
    const desk = await overview(GC, DAY);
    expect(desk).toMatchObject({ adCurrency: 'USD', totals: { spend: 30, shopifyRoas: null } });
  });

  it('reads and returns nothing about ads without the "View ads" right', async () => {
    accounts([{ id: 'a', currency: 'INR' }], [1000]);
    db.socialGrowthSettings.findFirst.mockResolvedValueOnce({ dailyBudget: dec(500) });
    const desk = await overview(GC, DAY, { includeAds: false });
    expect(db.adAccount.findMany).not.toHaveBeenCalled();
    expect(db.adInsightDaily.groupBy).not.toHaveBeenCalled();
    expect(desk).toMatchObject({ adsVisible: false, hasAds: false, campaigns: [] });
    expect(desk.settings.dailyBudget).toBeNull();
    expect(desk.totals).toMatchObject({ sales: 3000, spend: null, metaLeads: null, roas: null });

    db.socialCustomer.findMany.mockResolvedValueOnce([{ id: 'c', name: 'C', clientType: null }]);
    const [row] = await clientsSummary(GC.scope, { includeAds: false });
    expect(row).toMatchObject({ adsVisible: false, spend7d: null, roas7d: null, metaRoas7d: null });
  });
});

describe('Google Ads on the Growth desk', () => {
  const google = vi.mocked(googleAdsService.overview);
  const saved = (more: object = {}) =>
    google.mockResolvedValue({
      account: { timeZone: 'Asia/Kolkata', status: 'ENABLED' },
      readAt: '2026-12-02T01:00:00.000Z',
      savedFrom: null,
      totals: { spend: 250.5, leads: 3.75 },
      daily: [{ date: '2026-12-01', spend: 250.5, clicks: 120 }],
      campaigns: [
        { id: '11', name: 'Diwali', status: 'ACTIVE', spend: 250.5, leads: 3.75, ctr: 4 },
      ],
      ...more,
    } as never);

  beforeEach(() => {
    vi.clearAllMocks();
    accounts([], []);
    db.adAccount.findMany.mockResolvedValue([]);
    db.socialGoogleAdsAccount.findMany.mockResolvedValue([
      { googleCustomerId: '1', name: 'G', currency: 'INR' },
    ]);
  });

  it('takes the saved numbers of the same dates', async () => {
    saved();
    const desk = await overview(GC, DAY);
    expect(desk).toMatchObject({
      hasGoogleAds: true,
      googleError: null,
      totals: { googleSpend: 250.5, googleConversions: 3.75, spend: 250.5 },
    });
    expect(desk.googleCampaigns).toMatchObject([{ id: 'google:11', spend: 250.5, ctr: 0.04 }]);
    expect(google.mock.calls[0][2]).toEqual({
      mode: 'range',
      since: '2026-12-01',
      until: '2026-12-01',
    });
  });

  it('gives no number for dates that are not saved in full, and says why', async () => {
    saved({ savedFrom: '2026-12-01' });
    const older = await overview(GC, { ...DAY, from: '2026-11-01' });
    expect(older.googleError).toBe('Google Ads numbers are saved from 1 Dec 2026 only.');
    expect(older.totals).toMatchObject({ googleSpend: null, googleConversions: null });

    // Read at 23:30 in India, so the last half hour of the period is not in it.
    saved({ readAt: '2026-12-01T18:00:00.000Z' });
    expect((await overview(GC, DAY)).googleError).toBe(
      'Google Ads was last read on 1 Dec 2026, before these dates ended.'
    );
  });

  it('reads once more when only the end of the dates is missing', async () => {
    saved();
    const page = await google(GC.scope, '1', { mode: 'range', since: '', until: '' });
    google.mockClear();
    google.mockResolvedValueOnce({ ...page, readAt: '2026-12-01T18:00:00.000Z' });
    const desk = await overview(GC, DAY);
    expect(desk).toMatchObject({ googleError: null, totals: { googleSpend: 250.5 } });
    expect(google.mock.calls.map((call) => call[3])).toEqual([undefined, { fresh: true }]);

    // Older days are read by the overview itself: asking again would not bring them.
    google.mockClear();
    saved({ savedFrom: '2026-12-01' });
    await overview(GC, { ...DAY, from: '2026-11-01' });
    expect(google).toHaveBeenCalledTimes(1);
  });

  it('does not take numbers of two days ago for the last 7 days', async () => {
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    const week = { preset: '7d', from: null, to: null };
    saved({ readAt: hoursAgo(35) });
    expect((await overview(GC, week)).googleError).toBeNull();
    expect(google).toHaveBeenCalledTimes(1);
    saved({ readAt: hoursAgo(37) });
    const desk = await overview(GC, week);
    expect(desk.googleError).toMatch(/^Google Ads was last read on .* before these dates ended\.$/);
    expect(desk.totals.googleSpend).toBeNull();
    // Google does not answer for a closed account: it has no newer numbers.
    google.mockClear();
    saved({ readAt: hoursAgo(900), account: { timeZone: 'Asia/Kolkata', status: 'SUSPENDED' } });
    expect((await overview(GC, week)).totals.googleSpend).toBe(250.5);
    expect(google).toHaveBeenCalledTimes(1);
  });
});

describe('sessions of a range', () => {
  const day = (d: number) => new Date(Date.UTC(2026, 11, d));
  it("takes the store's count per day, else Google Analytics", () => {
    const store = [
      { date: day(1), sessions: 100 },
      { date: day(2), sessions: null },
    ];
    const website = [
      { date: day(1), sessions: 7 },
      { date: day(2), sessions: 8 },
    ];
    expect(sessionsInRange(store, website)).toBe(108);
    expect(sessionsInRange([], [])).toBeNull();
  });
});
