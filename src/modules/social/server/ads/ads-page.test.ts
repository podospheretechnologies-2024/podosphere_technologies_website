import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({
  after: () => {
    throw new Error('`after` was called outside a request scope.');
  },
}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_GRAPH_VERSION: 'v1', META_APP_SECRET: '' }),
}));
vi.mock('@/shared/lib/crypto', () => ({
  decrypt: (value: string) => value,
  encrypt: (value: string) => value,
}));
vi.mock('./meta-ads-oauth-state', () => ({}));
vi.mock('./ads.queue', () => ({ queueRangeRead: vi.fn(async () => undefined) }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { tokenExpired: vi.fn(async () => undefined) },
}));
vi.mock('@/shared/lib/prisma', async () => ({
  prisma: (await import('./ads-db.fixture')).fakeAdsDb(),
}));

import { prisma } from '@/shared/lib/prisma';
import { notificationService } from '../notifications/notification.service';
import { clearDb, type FakeAdsDb } from './ads-db.fixture';
import { liveOverview } from './ads-live-build.fixture';
import { fakeMeta, metaError } from './ads-meta.fixture';
import { queueRangeRead } from './ads.queue';
import { adsReads } from './ads-read';
import { entityChanged } from './ads-saved';
import { adsService } from './ads.service';
import { syncAccountNumbers, syncAccountStructure, type SyncAccount } from './ads-sync';
import type { AdsOverviewDateQuery } from './ads.schema';

const db = prisma as unknown as FakeAdsDb;
const TOKEN = 'secret-token';
const SCOPE = { organizationId: 'org', customerIds: ['client-a'] };
const DATES: AdsOverviewDateQuery = { mode: 'range', since: '2026-12-01', until: '2026-12-03' };
const WEEK: AdsOverviewDateQuery = { mode: 'preset', datePreset: 'last_7d' };
const NOW = new Date('2026-12-03T10:00:00.000+05:30');
const MINUTE = 60_000;

let meta: ReturnType<typeof fakeMeta>;
/** Work that runs after the page has its answer. */
let queued: (() => Promise<void>)[];
const later = (run: () => Promise<void>) => void queued.push(run);
const runQueued = async () => {
  for (const run of queued.splice(0)) await run();
};
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const account = () => db.adAccount.rows[0] as unknown as SyncAccount;

const open = (date: AdsOverviewDateQuery = DATES, options: { fresh?: boolean } = {}) =>
  adsReads.overview(SCOPE, 'act_1', date, { later, ...options });
/** What the worker does, and everything else is quiet: the page was looked at before. */
async function synced(...dates: AdsOverviewDateQuery[]) {
  await syncAccountStructure(account(), TOKEN);
  await syncAccountNumbers(account(), TOKEN);
  for (const date of dates) await open(date);
  await runQueued();
  meta.take();
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  clearDb(db);
  queued = [];
  meta = fakeMeta();
  await db.adAccount.create({
    data: { id: 'acc', externalId: 'act_1', customerId: 'client-a', accessTokenEncrypted: TOKEN },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the numbers of the page', () => {
  it('adds the days up to the sums of the ads, the campaign and the account', async () => {
    await synced(DATES);
    const page = await open();
    const ad = (id: string) => page.ads.find((item) => item.id === id)!;
    expect(ad('31')).toMatchObject({
      spend: 250.5,
      impressions: 3000,
      clicks: 120,
      linkClicks: 100,
      leads: 5,
      reach: 2500,
      ctr: 4,
      cpc: 2.0875,
      cpm: 83.5,
      costPerLead: 50.1,
    });
    expect(ad('32')).toMatchObject({
      spend: 249.5,
      impressions: 4500,
      clicks: 110,
      linkClicks: 98,
      leads: 6,
      reach: 3100,
    });
    expect(ad('32').ctr).toBeCloseTo(2.4444, 4);
    expect(ad('32').cpc).toBeCloseTo(2.2682, 4);
    expect(ad('32').costPerLead).toBeCloseTo(41.5833, 4);
    for (const all of [page.totals, page.campaigns[0], page.adSets[0]]) {
      expect(all).toMatchObject({
        spend: 500,
        impressions: 7500,
        clicks: 230,
        leads: 11,
        // Not 5600: a person who saw both ads counts once.
        reach: 5200,
      });
      expect(all.ctr).toBeCloseTo(3.0667, 4);
      expect(all.cpc).toBeCloseTo(2.1739, 4);
      expect(all.costPerLead).toBeCloseTo(45.4545, 4);
    }
    expect(page.campaigns[0].frequency).toBeCloseTo(1.4423, 4);
    expect(page.daily).toEqual([
      { date: '2026-12-01', spend: 149.5, clicks: 60 },
      { date: '2026-12-02', spend: 150.5, clicks: 70 },
      { date: '2026-12-03', spend: 200, clicks: 100 },
    ]);
    expect(page).toMatchObject({
      since: '2026-12-01',
      until: '2026-12-03',
      savedFrom: null,
      refreshing: false,
      notice: 'The people behind the leads are missing: connect the Facebook Page of this client.',
      readAt: NOW.toISOString(),
    });
    expect(meta.take()).toBe(0);
  });

  it('gives field by field what the live page gave', async () => {
    await synced(DATES);
    const saved = await open();
    const live = await liveOverview(
      saved.account,
      TOKEN,
      { since: '2026-12-01', until: '2026-12-03' },
      'Asia/Kolkata'
    );
    /** Every number with 3 decimals: Meta rounds its own rates at 6. */
    const rounded = (value: unknown): unknown =>
      typeof value === 'number'
        ? Number(value.toFixed(3))
        : Array.isArray(value)
          ? value.map(rounded)
          : value && typeof value === 'object'
            ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, rounded(one)]))
            : value;
    for (const part of ['totals', 'daily', 'campaigns', 'adSets', 'ads', 'liveAds'] as const) {
      expect(rounded(saved[part]), part).toEqual(rounded(live[part]));
    }
    // So the comparison is not one of empty things.
    expect(saved.ads[0]).toMatchObject({
      status: 'ACTIVE',
      primaryText: 'Text 31',
      attributionLabel: '7-day click or 1-day view',
      bidStrategyLabel: 'Cost cap',
      recommendations: 1,
      extra: {
        purchases: 2,
        purchaseValue: 999.5,
        outboundClicks: 32,
        landingPageViews: 75,
        goalResults: 5,
        goalLabel: 'Leads',
        videoAverageSeconds: 7,
        qualityRanking: 'Above average',
      },
    });
    expect(saved.adSets[0]).toMatchObject({
      budgetLabel: '₹300.50 Daily',
      targeting: { ageMin: 25, locations: ['IN', 'Jaipur'], interests: ['Sarees'] },
    });
    expect(saved.campaigns[0]).toMatchObject({ budgetType: 'lifetime', budgetAmount: 10000 });
  });

  it('keeps the money of an ad that Meta does not list any more, without the ad', async () => {
    await synced(DATES);
    meta.lists.ads = meta.lists.ads.filter((ad) => ad.id === '31');
    pass(2 * 60 * MINUTE);
    await syncAccountStructure(account(), TOKEN);
    const page = await open();
    expect(page.ads.map((ad) => ad.id)).toEqual(['31']);
    expect(page.totals).toMatchObject({ spend: 500, leads: 11 });
    // Its name stays for the reports.
    const report = await adsReads.report(SCOPE, 'act_1', DATES, 'ad', 'none', false, { later });
    expect(report.rows.map((row) => row.entityName)).toEqual(['Video ad', 'Picture ad']);
  });

  it('shows a dash, never 0, for days of an older version', async () => {
    await synced(DATES);
    db.socialSavedAnswer.rows.length = 0;
    for (const row of db.adInsightDaily.rows) {
      row.linkClicks = null;
      row.landingPageViews = null;
    }
    db.adInsightDaily.rows.splice(
      0,
      Infinity,
      ...db.adInsightDaily.rows.filter((row) => row.level !== 'account')
    );
    const page = await open();
    expect(page.totals).toMatchObject({ spend: 500, leads: 11, reach: 5200 });
    expect(page.daily).toHaveLength(3);
    expect(page.ads[0]).toMatchObject({ linkClicks: null, extra: { landingPageViews: null } });
    expect(page.notice).toContain('show a dash');
    // Only the period, which can't be added up.
    expect(meta.take()).toBe(4);

    // Read again since, but for an ad that Meta does not list any more.
    for (const row of db.adInsightDaily.rows) {
      if (row.entityId !== '32') Object.assign(row, { linkClicks: 1, landingPageViews: 1 });
    }
    expect((await open()).notice).toContain('show a dash');
    db.adEntity.rows.find((row) => row.externalId === '32')!.updatedAt = new Date(0);
    expect((await open()).notice).not.toContain('show a dash');
    const report = await adsReads.report(SCOPE, 'act_1', DATES, 'ad', 'none', false, { later });
    expect(report.rows).toHaveLength(2);
    expect(report.notice ?? '').not.toContain('show a dash');
  });

  it('shows the leads that the webhook saved, of these ads and this client only', async () => {
    await synced(DATES);
    const lead = (externalId: string, over: Record<string, unknown> = {}) =>
      db.socialLead.create({
        data: {
          externalId,
          customerId: 'client-a',
          createdAt: new Date('2026-12-02T05:00:00.000Z'),
          formId: 'f1',
          payload: { ad_id: '31', answers: { email: 'a@b.in' } },
          ...over,
        },
      });
    await lead('1');
    await lead('2', { payload: { ad_id: '777' } });
    await lead('3', { createdAt: new Date('2026-11-30T18:00:00.000Z') });
    await lead('4', { customerId: 'client-b' });
    await lead('5', { payload: { adgroup_id: '32' }, name: 'Asha', phone: '99' });
    const page = await open();
    expect(page.leads.map((item) => item.id).sort()).toEqual(['1', '5']);
    expect(page.leads.find((item) => item.id === '1')).toEqual({
      id: '1',
      createdTime: '2026-12-02T05:00:00.000Z',
      adId: '31',
      adName: 'Video ad',
      adsetId: '20',
      adsetName: 'Women 25 to 45',
      campaignId: '10',
      campaignName: 'Diwali leads',
      formId: 'f1',
      fields: [{ name: 'email', values: ['a@b.in'] }],
    });
    expect(page.leads.find((item) => item.id === '5')!.fields).toEqual([
      { name: 'full_name', values: ['Asha'] },
      { name: 'phone_number', values: ['99'] },
    ]);
    expect(page.notice).toBeNull();
  });
});

describe('calls to Meta', () => {
  it('asks nothing for what was read, for a side panel or for a second person', async () => {
    await synced(DATES);
    await open();
    await open();
    const history = await adsReads.entityHistory(SCOPE, 'act_1', 'ad', '31', DATES, { later });
    await runQueued();
    expect(meta.take()).toBe(0);
    expect(history.totals).toMatchObject({ spend: 250.5, leads: 5, reach: 2500, ctr: 4 });
    expect(history.history.map((day) => [day.date, day.spend, day.leads])).toEqual([
      ['2026-12-01', 100, 2],
      ['2026-12-02', 150.5, 3],
    ]);
  });

  it('asks 4 times for dates nobody opened, once', async () => {
    await synced(DATES);
    expect((await open(WEEK)).totals.reach).toBe(5200);
    expect(meta.take()).toBe(4);
    await open(WEEK);
    await runQueued();
    expect(meta.take()).toBe(0);
  });

  it('asks for the days of the workspace: "30 days" with today, also just after midnight', async () => {
    // 1 January, 01:00 in India; still 31 December in UTC.
    vi.setSystemTime(new Date('2026-12-31T19:30:00.000Z'));
    await synced();
    const thirty = { since: '2026-12-03', until: '2027-01-01' };
    const page = await open({ mode: 'preset', datePreset: 'last_30d' });
    expect(page).toMatchObject({ ...thirty, datePreset: 'last_30d', totals: { spend: 200 } });
    expect(meta.calls.map(({ params }) => JSON.parse(params.time_range))).toEqual(
      Array(4).fill(thirty)
    );
  });

  it('shows the reach of last night at once, and reads it again after the page', async () => {
    await synced(WEEK);
    pass(25 * 60 * MINUTE);
    const page = await open(WEEK);
    expect(meta.take()).toBe(0);
    expect(page).toMatchObject({ until: '2026-12-04', refreshing: true, totals: { reach: 5200 } });
    await runQueued();
    // The period, and Meta's recommendations of the day.
    expect(meta.take()).toBe(5);
    expect((await open(WEEK)).refreshing).toBe(false);
  });

  it('shows no reach of other dates when the right one can not be read', async () => {
    await synced(WEEK);
    pass(25 * 60 * MINUTE);
    meta.instead = ({ params }) =>
      params.time_range && !params.time_increment ? metaError(2, 'later') : undefined;
    const dash = { reach: null, notice: expect.stringContaining('reach of these dates') };
    // While it is being read: the one of last night.
    expect((await open(WEEK)).totals.reach).toBe(5200);
    await runQueued();
    const page = await open(WEEK);
    expect({ reach: page.totals.reach, notice: page.notice }).toEqual(dash);
    expect(page.ads[0]).toMatchObject({ reach: null, extra: { goalResults: null } });
    const panel = await adsReads.entityHistory(SCOPE, 'act_1', 'ad', '31', WEEK, { later });
    expect({ reach: panel.totals.reach, notice: panel.notice }).toEqual(dash);
    // The login is gone: nobody will read it.
    db.adAccount.rows[0].accessTokenEncrypted = null;
    pass(6 * MINUTE);
    expect((await open(WEEK)).totals.reach).toBeNull();
  });

  it('reads the reach of today again when it is 2 hours old and opened, and says from when it is', async () => {
    await synced(WEEK, DATES);
    pass(119 * MINUTE);
    await open(WEEK);
    await runQueued();
    expect(meta.take()).toBe(0);
    pass(2 * MINUTE);
    await syncAccountNumbers(account(), TOKEN);
    meta.take();
    const page = await open(WEEK);
    expect(page).toMatchObject({ refreshing: true, totals: { reach: 5200 } });
    expect(page.notice).toContain(
      'Reach, frequency and results by goal are from 3 Dec 2026, 10:00 am.'
    );
    const panel = await adsReads.entityHistory(SCOPE, 'act_1', 'ad', '31', WEEK, { later });
    expect(panel.notice).toContain('are from 3 Dec 2026, 10:00 am');
    await runQueued();
    expect(meta.take()).toBe(4);
    const after = await open(WEEK);
    await runQueued();
    expect(meta.take()).toBe(0);
    expect(after.refreshing).toBe(false);
    expect(after.notice).not.toContain('results by goal are from');
  });

  it('makes reports of our rows, and saves the ones that Meta has to split', async () => {
    await synced(DATES);
    const report = (breakdown: 'none' | 'age', compare: boolean) =>
      adsReads.report(SCOPE, 'act_1', DATES, 'ad', breakdown, compare, { later });
    const plain = await report('none', true);
    expect(meta.take()).toBe(0);
    expect(plain.rows[0]).toMatchObject({ entityId: '31', spend: 250.5, reach: 2500, leads: 5 });
    expect(plain).toMatchObject({ compareSince: '2026-11-28', compareUntil: '2026-11-30' });
    expect((await report('age', false)).rows).toHaveLength(4);
    expect(meta.take()).toBe(1);
    await report('age', true);
    expect(meta.take()).toBe(2);
    await report('age', false);
    await report('age', true);
    expect(meta.take()).toBe(0);
  });

  it('puts the days before next to a report', async () => {
    await synced();
    const day = { mode: 'range', since: '2026-12-02', until: '2026-12-02' } as const;
    const { rows } = await adsReads.report(SCOPE, 'act_1', day, 'ad', 'none', true, { later });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      spend: 150.5,
      previous: { spend: 100, impressions: 1000, clicks: 50, leads: 2 },
    });
  });

  it('reads everything of the page on Refresh, and not again within 5 minutes', async () => {
    await synced(DATES);
    pass(6 * MINUTE);
    meta.days = meta.days.map((row) => (row.day === '2026-12-03' ? { ...row, spend: 210 } : row));
    const page = await open(DATES, { fresh: true });
    expect(meta.take()).toBe(11);
    expect(page).toMatchObject({ totals: { spend: 510 }, readAt: new Date().toISOString() });
    pass(2 * MINUTE);
    const again = await open(DATES, { fresh: true });
    expect(meta.take()).toBe(0);
    expect(again.notice).toContain('These are the newest numbers.');
    expect(again.notice).toContain('3 minutes');
  });

  it('keeps the page as it is when Meta does not answer', async () => {
    await synced(DATES);
    const before = await open();
    pass(6 * MINUTE);
    meta.instead = () => metaError(2, `Service down for access_token=${TOKEN}`);
    const page = await open(DATES, { fresh: true });
    expect(page.notice).toContain('failed');
    expect(JSON.stringify(page) + JSON.stringify(db.socialSavedAnswer.rows)).not.toContain(TOKEN);
    expect({ ...page, notice: null }).toEqual({ ...before, notice: null });
    meta.instead = () => {
      throw new TypeError('fetch failed');
    };
    pass(6 * MINUTE);
    expect(await open(DATES, { fresh: true })).toMatchObject({ totals: { spend: 500 } });
  });

  it('asks nothing while a limit of Meta lasts, for as long as Meta says', async () => {
    await synced(DATES);
    pass(6 * MINUTE);
    const usage = { act_1: [{ call_count: 100, estimated_time_to_regain_access: 12 }] };
    meta.instead = () =>
      metaError(80004, 'too many calls', { 'x-business-use-case-usage': JSON.stringify(usage) });
    const limited = await open(DATES, { fresh: true });
    expect(limited).toMatchObject({ totals: { spend: 500 } });
    expect(limited.notice).toContain('12 minutes');
    meta.instead = null;
    meta.take();
    pass(11 * MINUTE);
    await open(DATES, { fresh: true });
    await open(WEEK);
    await syncAccountStructure(account(), TOKEN);
    await syncAccountNumbers(account(), TOKEN);
    await expect(adsReads.audiences(SCOPE, 'act_1', { later })).rejects.toMatchObject({
      status: 429,
    });
    await runQueued();
    expect(meta.take()).toBe(0);
    pass(2 * MINUTE);
    await open(DATES, { fresh: true });
    expect(meta.take()).toBe(11);
  });
});

describe('an account that was never read', () => {
  it('waits for Meta once and leaves the older days to the worker', async () => {
    const page = await open();
    expect(meta.take()).toBe(11);
    expect(page).toMatchObject({ totals: { spend: 500, reach: 5200 }, savedFrom: null });
    await runQueued();
    // Meta's recommendations.
    expect(meta.take()).toBe(1);
    expect(queueRangeRead).toHaveBeenCalledWith('acc', '2026-09-05');
    await open();
    expect(meta.take()).toBe(0);
  });

  it('gives the error of Meta, or of a missing login', async () => {
    meta.instead = () => metaError(190, `Bad token ${TOKEN}`);
    await expect(open()).rejects.toMatchObject({ status: 503 });
    expect(db.adAccount.rows[0].refreshNeeded).toBe(true);
    expect(notificationService.tokenExpired).toHaveBeenCalledTimes(1);
    meta.take();
    db.adAccount.rows[0].accessTokenEncrypted = null;
    await expect(open()).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining('This ad account is not connected'),
    });
    expect(meta.take()).toBe(0);
  });

  it('never shows the half of a first read as the numbers of the account', async () => {
    for (const refused of ['campaign', 'ad']) {
      clearDb(db);
      await db.adAccount.create({
        data: {
          id: 'acc',
          externalId: 'act_1',
          customerId: 'client-a',
          accessTokenEncrypted: TOKEN,
        },
      });
      meta.instead = ({ params }) =>
        params.level === refused && params.time_increment ? metaError(2, 'Not now') : undefined;
      await expect(open()).rejects.toMatchObject({ message: 'Meta: Not now' });
      // The other levels were saved.
      expect(db.adInsightDaily.rows.length).toBeGreaterThan(0);
      pass(MINUTE);
      await expect(open()).rejects.toMatchObject({ status: 502, message: 'Meta: Not now' });
      // The same after a failed try of the worker.
      await syncAccountNumbers(account(), TOKEN);
      await expect(open()).rejects.toMatchObject({ message: 'Meta: Not now' });
      meta.instead = null;
      pass(6 * MINUTE);
      expect(await open()).toMatchObject({ totals: { spend: 500 }, notice: expect.anything() });
    }
  });

  it('asks a second person to look again while the first read runs, or its worker was killed', async () => {
    // The other levels are there; the answer for the ads never comes.
    meta.instead = ({ params }) =>
      params.level === 'ad' && params.time_increment
        ? new Promise<never>(() => undefined)
        : undefined;
    void syncAccountNumbers(account(), TOKEN);
    await vi.waitFor(() =>
      expect(db.adInsightDaily.rows.some((row) => row.level === 'campaign')).toBe(true)
    );
    meta.instead = null;
    meta.take();
    for (const minutes of [0, 14]) {
      pass(minutes * MINUTE);
      await expect(open()).rejects.toMatchObject({
        status: 429,
        message: expect.stringContaining('right now'),
      });
    }
    expect(meta.take()).toBe(0);
    pass(2 * MINUTE);
    expect((await open()).totals.spend).toBe(500);
  });

  it('shows the rows of an older version when the first read fails, and says so', async () => {
    await synced(DATES);
    db.socialSavedAnswer.rows.length = 0;
    db.socialSyncState.rows.length = 0;
    pass(60 * MINUTE);
    meta.instead = ({ params }) => (params.time_increment ? metaError(2, 'Not now') : undefined);
    await syncAccountNumbers(account(), TOKEN);
    const page = await open();
    expect(page.totals.spend).toBe(500);
    expect(page.notice).toContain('The last read from Meta failed.');
    expect(page.notice).toContain('Not now');
  });

  it('asks Meta once in 5 minutes while it is down, also for a report nobody opened', async () => {
    meta.instead = () => metaError(2, 'Down');
    await expect(open()).rejects.toMatchObject({ status: 502 });
    expect(meta.take()).toBeGreaterThan(0);
    pass(4 * MINUTE);
    await expect(open()).rejects.toMatchObject({ status: 502, message: 'Meta: Down' });
    await expect(open(WEEK, { fresh: true })).rejects.toMatchObject({ status: 502 });
    expect(meta.take()).toBe(0);
    pass(2 * MINUTE);
    await expect(open()).rejects.toMatchObject({ status: 502 });
    expect(meta.take()).toBeGreaterThan(0);

    meta.instead = null;
    pass(6 * MINUTE);
    await open();
    meta.instead = () => metaError(2, 'Down');
    meta.take();
    const report = () => adsReads.report(SCOPE, 'act_1', DATES, 'ad', 'age', false, { later });
    await expect(report()).rejects.toMatchObject({ status: 502 });
    const calls = meta.take();
    await expect(report()).rejects.toMatchObject({ status: 502, message: 'Meta: Down' });
    expect([calls > 0, meta.take()]).toEqual([true, 0]);
    // Connected again: at once.
    await adsService.setAccountToken('org', 'act_1', TOKEN);
    meta.instead = null;
    expect((await report()).rows).toHaveLength(4);
  });

  it('reads the campaigns when the worker had only its numbers', async () => {
    await syncAccountNumbers(account(), TOKEN);
    meta.take();
    expect((await open()).campaigns).toHaveLength(1);
    // The lists and the period.
    expect(meta.take()).toBe(7);
  });

  it('is read after the page when the worker did not come for a day', async () => {
    await synced(DATES);
    pass(27 * 60 * MINUTE);
    meta.days = meta.days.map((row) => (row.day === '2026-12-03' ? { ...row, spend: 210 } : row));
    const page = await open();
    expect(meta.take()).toBe(0);
    expect(page).toMatchObject({ totals: { spend: 500 }, refreshing: true });
    await runQueued();
    expect(await open()).toMatchObject({ totals: { spend: 510 }, refreshing: false });
  });

  it('still shows the saved numbers when the login is gone', async () => {
    await synced(DATES);
    db.adAccount.rows[0].accessTokenEncrypted = null;
    pass(48 * 60 * MINUTE);
    expect((await open()).totals).toMatchObject({ spend: 500, reach: 5200 });
    await runQueued();
    expect(meta.take()).toBe(0);
  });
});

describe('days before the saved ones', () => {
  it('says from when the numbers are, and has the worker read the rest', async () => {
    await synced();
    const page = await open({ mode: 'range', since: '2026-08-01', until: '2026-12-03' });
    expect(page).toMatchObject({ savedFrom: '2026-09-05', refreshing: true });
    expect(page.notice).toContain('before 5 Sept 2026');
    await runQueued();
    expect(queueRangeRead).toHaveBeenCalledWith('acc', '2026-08-01');
  });

  it('knows no spend, not a spend of 0, when all of the dates are before the saved ones', async () => {
    await synced();
    const old = { mode: 'range', since: '2026-07-01', until: '2026-07-31' } as const;
    const page = await open(old);
    expect(page).toMatchObject({ savedFrom: '2026-09-05', notSaved: true });
    expect(page.notice).toContain('before 5 Sept 2026');
    const panel = await adsReads.entityHistory(SCOPE, 'act_1', 'ad', '31', old, { later });
    expect(panel.notSaved).toBe(true);
    const table = await adsReads.report(SCOPE, 'act_1', old, 'ad', 'none', false, { later });
    expect(table).toMatchObject({ notSaved: true, rows: [] });
    expect((await open()).notSaved).toBe(false);
  });

  it('asks nothing for days that are too old for Meta, and says so', async () => {
    await synced(DATES);
    const january = { mode: 'range', since: '2023-01-01', until: '2023-01-31' } as const;
    const tooOld = 'Meta gives numbers for 37 months only: there are none before 4 Nov 2023.';
    const page = await open(january);
    expect(page).toMatchObject({ notSaved: true, refreshing: false, notice: tooOld });
    const report = (breakdown: 'none' | 'age') =>
      adsReads.report(SCOPE, 'act_1', january, 'ad', breakdown, false, { later });
    for (const table of [await report('none'), await report('age')]) {
      expect(table).toMatchObject({ rows: [], notSaved: true, notice: tooOld });
    }
    await runQueued();
    expect(meta.take()).toBe(0);
    expect(queueRangeRead).not.toHaveBeenCalled();

    // Some of the days are not too old: these are read.
    const long = await open({ mode: 'range', since: '2023-01-01', until: '2026-12-03' });
    expect(long.notice).toContain(tooOld);
    expect(long.notice).toContain('before 5 Sept 2026 are not read from Meta yet');
    expect(long.refreshing).toBe(true);
    await runQueued();
    expect(queueRangeRead).toHaveBeenCalledWith('acc', '2023-11-04');
    const asked = meta.calls.map(({ params }) => params.time_range).filter(Boolean);
    expect(new Set(asked)).toEqual(new Set(['{"since":"2023-11-04","until":"2026-12-03"}']));
  });

  it('does not count days before a hole that the last version left', async () => {
    await synced();
    // Its last read was 45 days ago, and Meta refuses what is older than 30.
    db.socialSavedAnswer.rows.length = 0;
    const lastRead = new Date(Date.now() - 45 * 24 * 60 * MINUTE);
    Object.assign(
      db.socialSyncState.rows.find((row) => row.kind === 'ads.insights')!,
      {
        lastSuccessAt: lastRead,
        backfillDoneAt: lastRead,
      }
    );
    meta.instead = ({ params }) =>
      params.time_range?.includes('2026-11-03') ? metaError(2, 'later') : undefined;
    await syncAccountNumbers(account(), TOKEN);
    const page = await open({ mode: 'range', since: '2026-10-01', until: '2026-12-03' });
    expect(page.savedFrom).toBe('2026-11-04');
    expect(page.notice).toContain('before 4 Nov 2026 are not read from Meta yet');
  });

  it('stops looking again when the worker or its queue does not come', async () => {
    await synced();
    const far = { mode: 'range', since: '2026-05-01', until: '2026-12-03' } as const;
    expect((await open(far)).refreshing).toBe(true);
    await runQueued();
    pass(9 * MINUTE);
    expect((await open(far)).refreshing).toBe(true);
    await runQueued();
    pass(2 * MINUTE);
    const page = await open(far);
    expect(page).toMatchObject({ refreshing: false, savedFrom: '2026-09-05' });
    // The worker works on it: worth looking again.
    db.socialSavedAnswer.rows.find((row) => row.key === 'numbers')!.attemptAt = new Date();
    expect((await open(far)).refreshing).toBe(true);
  });

  it('does not ask on and on for older days that Meta refuses, and calls the newest ones fresh', async () => {
    meta.instead = ({ params }) =>
      params.time_range?.includes('2026-10-04') ? metaError(2, 'later') : undefined;
    await synced(DATES);
    const page = await open({ mode: 'range', since: '2026-08-01', until: '2026-12-03' });
    expect(page).toMatchObject({ savedFrom: '2026-10-05', refreshing: false });
    expect(page.readAt).toBe(NOW.toISOString());
    expect(page.notice).not.toContain('failed');
    await runQueued();
    expect(queueRangeRead).not.toHaveBeenCalled();
  });
});

describe('changes made here', () => {
  it('stay when a read that began before them ends, and follow a later one', async () => {
    await synced(DATES);
    const start = Date.now();
    meta.instead = async (asked) => {
      if (!asked.path.endsWith('/ads')) return undefined;
      // Five seconds into the read, somebody turns the ad off here.
      vi.setSystemTime(start + 5000);
      await entityChanged('acc', '31', { status: 'PAUSED' });
      return undefined;
    };
    await syncAccountStructure(account(), TOKEN);
    const status = async () => (await open()).ads.find((ad) => ad.id === '31')?.status;
    expect(await status()).toBe('PAUSED');
    meta.instead = null;
    // Read right after the change: the list of Meta can still be the old one.
    vi.setSystemTime(start + 10_000);
    await syncAccountStructure(account(), TOKEN);
    expect(await status()).toBe('PAUSED');
    vi.setSystemTime(start + 66_000);
    await syncAccountStructure(account(), TOKEN);
    expect(await status()).toBe('ACTIVE');
  });

  it('takes at once what Meta knows more after an ad is turned on', async () => {
    await synced(DATES);
    const status = () => db.adEntity.rows.find((row) => row.externalId === '32')!.status;
    const listed = async (effective_status: string) => {
      meta.lists.ads[0].effective_status = effective_status;
      pass(2000);
      await syncAccountStructure(account(), TOKEN);
    };
    pass(MINUTE);
    await entityChanged('acc', '32', { status: 'ACTIVE' });
    await listed('PAUSED');
    expect(status()).toBe('ACTIVE');
    await listed('CAMPAIGN_PAUSED');
    expect(status()).toBe('CAMPAIGN_PAUSED');
    pass(2 * MINUTE);
    await entityChanged('acc', '32', { status: 'PAUSED' });
    await listed('CAMPAIGN_PAUSED');
    expect(status()).toBe('PAUSED');
  });
});

describe('client isolation', () => {
  it('gives nothing of an account outside the scope', async () => {
    await synced(DATES);
    const other = { organizationId: 'org', customerIds: ['client-b'] };
    const elsewhere = { organizationId: 'org-2', customerIds: 'all' as const };
    for (const scope of [other, elsewhere]) {
      for (const work of [
        adsReads.overview(scope, 'act_1', DATES, { later }),
        adsReads.entityHistory(scope, 'act_1', 'ad', '31', DATES, { later }),
        adsReads.report(scope, 'act_1', DATES, 'ad', 'none', false, { later }),
        adsReads.report(scope, 'act_1', DATES, 'ad', 'age', false, { later }),
        adsReads.audiences(scope, 'act_1', { later }),
        adsReads.catalogs(scope, 'act_1', { later }),
      ]) {
        await expect(work).rejects.toMatchObject({ status: 404 });
      }
    }
    expect(meta.take()).toBe(0);
  });

  it('knows no ad of another account', async () => {
    await synced(DATES);
    await db.adEntity.createMany({
      data: [{ adAccountId: 'other', level: 'ad', externalId: '55', name: 'x', status: 'ACTIVE' }],
    });
    await expect(
      adsReads.entityHistory(SCOPE, 'act_1', 'ad', '55', DATES, { later })
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('audiences and catalogs', () => {
  it('are saved, and a failed read is not saved as an empty list', async () => {
    meta.instead = () => metaError(2, 'Service temporarily unavailable');
    await expect(adsReads.audiences(SCOPE, 'act_1', { later })).rejects.toMatchObject({
      status: 502,
    });
    await expect(adsReads.catalogs(SCOPE, 'act_1', { later })).rejects.toMatchObject({
      status: 502,
    });
    meta.instead = null;
    pass(6 * MINUTE);
    meta.take();
    const first = await adsReads.audiences(SCOPE, 'act_1', { later });
    expect(first.audiences).toMatchObject([{ id: '900', name: 'Buyers' }]);
    expect(meta.take()).toBe(1);
    expect(await adsReads.audiences(SCOPE, 'act_1', { later })).toEqual(first);
    expect(meta.take()).toBe(0);
  });
});
