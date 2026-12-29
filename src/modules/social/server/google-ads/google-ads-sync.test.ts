import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ after: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({
  decrypt: () => 'secret-token',
  encrypt: (value: string) => value,
}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ GOOGLE_ADS_CLIENT_ID: 'id', GOOGLE_ADS_CLIENT_SECRET: 's' }),
}));
vi.mock('@/shared/server/org-time-zone', () => ({ orgTimeZone: async () => 'Asia/Kolkata' }));

const { store, redis } = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    store,
    redis: {
      incr: async (key: string) => store.set(key, String(Number(store.get(key) ?? 0) + 1)),
      expire: async () => 1,
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => store.set(key, value),
    },
  };
});
vi.mock('@/shared/lib/redis', () => ({ redis }));

const { saved, entities, daily, accounts, google } = await vi.hoisted(async () => {
  const { fakeSavedAnswers } = await import('../saved-answers/saved-answer.fake');
  const { fakeGoogle, fakeTable } = await import('./google-ads.fake');
  return {
    saved: fakeSavedAnswers(),
    entities: fakeTable(['accountId', 'level', 'externalId']),
    daily: fakeTable(['accountId', 'level', 'entityId', 'date']),
    accounts: { rows: [] as Record<string, unknown>[] },
    google: fakeGoogle(),
  };
});
vi.mock('@/shared/lib/prisma', () => {
  type Where = {
    id?: string;
    googleCustomerId?: string;
    organizationId?: string;
    customerId?: { in: string[] };
  };
  const find = (where: Where = {}) =>
    accounts.rows.filter(
      (row) =>
        (!where.id || row.id === where.id) &&
        (!where.googleCustomerId || row.googleCustomerId === where.googleCustomerId) &&
        (!where.organizationId || row.organizationId === where.organizationId) &&
        (!where.customerId || where.customerId.in.includes(String(row.customerId)))
    );
  return {
    prisma: {
      socialSavedAnswer: saved.table,
      socialGoogleAdsEntity: entities,
      socialGoogleAdsDaily: daily,
      socialGoogleAdsAccount: {
        findFirst: async ({ where }: { where: Where }) => find(where)[0] ?? null,
        findUnique: async ({ where }: { where: Where }) => find(where)[0] ?? null,
        findMany: async ({ where }: { where?: Where } = {}) => find(where),
      },
      socialGoogleAdsConnection: {
        // The database takes the accounts and their rows along.
        deleteMany: async () => accounts.rows.splice(0),
      },
      $transaction: (work: Promise<unknown>[]) => Promise.all(work),
    },
  };
});

import { after } from 'next/server';
import type { FakeDay } from './google-ads.fake';
import { googleAdsReport } from './google-ads-report.service';
import { setStopping } from '../saved-answers/stop';
import { quotaWait } from './google-ads-limits';
import { googleEntityChanged, type GoogleNumbers } from './google-ads-sync';
import { googleAdsService } from './google-ads.service';
import { syncGoogleAds } from './google-ads.worker';
import { liveBuild } from './live-build.fixture';

const ID = '1234567890';
const scope = { organizationId: 'org-1', customerIds: ['client-a'] };
const NOW = new Date('2026-12-03T06:30:00.000Z');
const HOUR = 3_600_000;
const range = (since: string, until: string) => ({ mode: 'range' as const, since, until });
const DATES = range('2026-12-01', '2026-12-03');
const later = vi.fn();

const open = (date: Parameters<typeof googleAdsService.overview>[2] = DATES, fresh = false) =>
  googleAdsService.overview(scope, ID, date, { fresh, later });
/** The operations that `work` costs. */
async function cost(work: () => Promise<unknown>): Promise<number> {
  const before = google.queries.length;
  await work();
  return google.queries.length - before;
}
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);
const numbers = () =>
  saved.rows.find((row) => row.kind === 'sync' && row.key === 'numbers')!.payload as GoogleNumbers;

const campaign = (id: string, status: string, budget = 500, name = `Campaign ${id}`) => ({
  id,
  campaign: { id, name, status, advertisingChannelType: 'SEARCH' },
  campaignBudget: { amountMicros: String(budget * 1_000_000), explicitlyShared: false },
});
const adGroup = (id: string, campaignId: string, status = 'ENABLED') => ({
  id,
  adGroup: { id, name: `Group ${id}`, status },
  campaign: { id: campaignId, name: `Campaign ${campaignId}` },
});
const ad = (id: string, groupId: string, campaignId: string, status = 'ENABLED') => ({
  id: `${groupId}~${id}`,
  adGroupAd: {
    status,
    ad: {
      id,
      responsiveSearchAd: {
        headlines: [{ text: `Headline ${id}` }],
        descriptions: [{ text: 'One' }, { text: 'Two' }, { text: 'Three' }],
      },
    },
  },
  adGroup: { id: groupId, name: `Group ${groupId}` },
  campaign: { id: campaignId, name: `Campaign ${campaignId}` },
});

/** cost, impressions, clicks, conversions */
type Numbers = [number, number, number, number];
const day = (level: FakeDay['level'], id: string, date: string, numbers: Numbers): FakeDay => {
  const [spent, impressions, clicks, conversions] = numbers;
  return { level, id, date, cost: spent, impressions, clicks, conversions };
};

const account = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  organizationId: 'org-1',
  customerId: 'client-a',
  googleCustomerId: ID,
  loginCustomerId: null,
  name: 'Sweets',
  currency: 'INR',
  timeZone: 'Asia/Kolkata',
  status: 'ENABLED',
  connection: { id: 'conn', accessToken: 'x', refreshToken: 'y', tokenExpiration: null },
  ...more,
});

const refusal = (quotaError: string, retryDelay?: string, status = 429) =>
  new Response(
    JSON.stringify({
      error: {
        code: status,
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            errors: [
              {
                message: 'Too many requests',
                errorCode: { quotaError },
                details: { quotaErrorDetails: { rateScope: 'DEVELOPER', retryDelay } },
              },
            ],
          },
        ],
      },
    }),
    { status }
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  later.mockReset();
  store.clear();
  for (const rows of [saved.rows, entities.rows, daily.rows, accounts.rows, google.queries]) {
    rows.length = 0;
  }
  accounts.rows.push(account('acc'));
  google.before = () => null;
  google.entities = {
    campaign: [campaign('11', 'ENABLED'), campaign('12', 'REMOVED')],
    ad_group: [adGroup('21', '11')],
    ad: [ad('31', '21', '11')],
  };
  const first: Numbers = [100, 1000, 50, 2.5];
  const second: Numbers = [150.5, 2000, 70, 1.25];
  google.days = [
    ...(['campaign', 'ad_group', 'ad'] as const).flatMap((level) => {
      const id = { campaign: '11', ad_group: '21', ad: '21~31' }[level];
      return [day(level, id, '2026-12-01', first), day(level, id, '2026-12-02', second)];
    }),
    day('campaign', '12', '2026-12-01', [20, 300, 5, 0]),
  ];
  vi.stubGlobal('fetch', vi.fn(google.fetch));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the numbers of the page', () => {
  it('counts a removed campaign in the totals, not in the list', async () => {
    const page = await open();
    expect(page.totals).toMatchObject({
      spend: 270.5,
      impressions: 3300,
      clicks: 125,
      leads: 3.75,
      reach: null,
    });
    expect(page.totals.ctr).toBeCloseTo(3.7879, 4);
    expect(page.totals.cpc).toBeCloseTo(2.164, 4);
    expect(page.totals.costPerLead).toBeCloseTo(72.1333, 4);
    expect(page.campaigns).toHaveLength(1);
    expect(page.campaigns[0]).toMatchObject({
      id: '11',
      status: 'ACTIVE',
      budgetAmount: 500,
      sharedBudget: false,
      spend: 250.5,
      impressions: 3000,
      clicks: 120,
      leads: 3.75,
      ctr: 4,
      cpc: 2.0875,
    });
    expect(page.daily).toEqual([
      { date: '2026-12-01', spend: 120, clicks: 55 },
      { date: '2026-12-02', spend: 150.5, clicks: 70 },
    ]);
    expect(page.ads[0]).toMatchObject({ id: '31', adsetId: '21', campaignId: '11', spend: 250.5 });
    expect(page).toMatchObject({ savedFrom: null, readAt: NOW.toISOString(), notice: null });
  });

  it('is the same as the live build, field by field, for any dates', async () => {
    // Always the same made-up numbers: 6 campaigns, 12 ad groups and 24 ads in 60 days.
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 16_807) % 2_147_483_647;
      return seed % max;
    };
    const dates = Array.from({ length: 60 }, (_, i) =>
      new Date(+NOW - i * 24 * HOUR).toISOString().slice(0, 10)
    );
    google.days = [];
    google.entities = { campaign: [], ad_group: [], ad: [] };
    const status = (n: number) => ['ENABLED', 'PAUSED', 'REMOVED'][n % 3];
    for (let c = 1; c <= 6; c++) {
      google.entities.campaign.push(campaign(`${c}`, status(c), 100 * c + 0.5));
      for (let g = 1; g <= 2; g++) {
        const group = `${c}${g}`;
        google.entities.ad_group.push(adGroup(group, `${c}`, status(c + g)));
        for (const a of [`${group}1`, `${group}2`]) {
          google.entities.ad.push(ad(a, group, `${c}`, status(c + g + Number(a))));
        }
      }
    }
    for (const date of dates) {
      const rows = google.entities.ad.map((row) => ({
        row,
        numbers: [random(90_000) / 100, random(5000), random(300), random(900) / 100] as Numbers,
      }));
      const add = (level: FakeDay['level'], id: string, part: typeof rows) =>
        google.days.push(
          day(
            level,
            id,
            date,
            [0, 1, 2, 3].map((i) => part.reduce((sum, one) => sum + one.numbers[i], 0)) as Numbers
          )
        );
      for (const one of rows) add('ad', one.row.id, [one]);
      for (const { id } of google.entities.ad_group) {
        add(
          'ad_group',
          id,
          rows.filter((one) => one.row.adGroup?.id === id)
        );
      }
      for (const { id } of google.entities.campaign) {
        add(
          'campaign',
          id,
          rows.filter((one) => one.row.campaign?.id === id)
        );
      }
    }

    const run = async (query: string) => google.answer(query);
    for (const [since, until] of [
      [dates[0], dates[0]],
      [dates[6], dates[0]],
      [dates[29], dates[0]],
      [dates[59], dates[0]],
      [dates[40], dates[12]],
      ['2026-10-01', '2026-10-02'],
    ]) {
      const live = await liveBuild(run, { currency: 'INR' }, { since, until });
      const page = await open(range(since, until));
      expect(page.campaigns).toHaveLength(4);
      // Floating point alone may differ, and Google Ads has no reach: it was 0 and is empty now.
      const round = (value: unknown) =>
        JSON.parse(
          JSON.stringify(value, (_key, part) =>
            typeof part === 'number' ? Number(part.toFixed(6)) : part
          )
        );
      const { totals, daily: days, campaigns, adGroups, ads } = page;
      expect(
        round({ totals: { ...totals, reach: 0 }, daily: days, campaigns, adGroups, ads })
      ).toEqual(round(live));
    }
    // One read of the account served all of them; the live build cost five for each.
    expect(google.queries).toHaveLength(6);
  });

  it('drops a row that Google no longer sends, and a campaign that is gone', async () => {
    await open();
    google.days = google.days.filter((row) => row.date !== '2026-12-02');
    google.entities.campaign = [campaign('12', 'REMOVED')];
    wait(6 * 60_000);
    const page = await open(DATES, true);
    expect(page.totals.spend).toBe(120);
    expect(page.campaigns).toEqual([]);
    // The row stays, for old names.
    expect(entities.rows.filter((row) => row.level === 'campaign')).toHaveLength(1);
  });
});

describe('what it costs', () => {
  const preset = (datePreset: 'last_7d' | 'last_90d') => ({ mode: 'preset' as const, datePreset });

  it('six operations the first time, then none for any date or person', async () => {
    expect(await cost(() => open())).toBe(6);
    expect(await cost(() => open())).toBe(0);
    expect(await cost(() => open(preset('last_7d')))).toBe(0);
    expect(await cost(() => open(preset('last_90d')))).toBe(0);
    expect(store.get('gads:ops:2026-12-02')).toBe('6');
    expect(later).not.toHaveBeenCalled();
  });

  it('asks once when a report opens several periods at the same time', async () => {
    const dates = [DATES, range('2026-11-16', '2026-11-30'), range('2026-08-01', '2026-08-31')];
    const pages = await Promise.all(
      [...dates, range('2026-08-01', '2026-08-15')].map((d) => open(d))
    );
    // The account once, and the 180 days before that once.
    expect(google.queries).toHaveLength(6 + 3);
    expect(pages.map((page) => page.totals.spend)).toEqual([270.5, 0, 0, 0]);
    expect(pages.map((page) => page.savedFrom)).toEqual([null, null, null, null]);
  });

  it('Refresh: six, and none again within 5 minutes', async () => {
    await open();
    wait(6 * 60_000);
    expect(await cost(() => open(DATES, true))).toBe(6);
    let again = '';
    expect(await cost(async () => (again = (await open(DATES, true)).notice ?? ''))).toBe(0);
    expect(again).toContain('can be asked again in 5 minutes');
  });

  it('reads numbers of a day ago after the page is there', async () => {
    await open();
    wait(25 * HOUR);
    expect(await cost(open)).toBe(0);
    expect((await open()).refreshing).toBe(true);
    expect(await cost(() => later.mock.calls[0][0]())).toBe(6);
    expect((await open()).refreshing).toBe(false);
  });

  it('gives new numbers to several people who ask at once, for one read', async () => {
    await open();
    wait(25 * HOUR);
    const now = new Date().toISOString();
    // In the worker a background read starts right away: `after` only works for a page.
    vi.mocked(after).mockImplementationOnce(() => {
      throw new Error('outside a request');
    });
    const spent = await cost(async () => {
      expect((await googleAdsService.overview(scope, ID, DATES)).readAt).toBe(NOW.toISOString());
      const pages = await Promise.all([open(DATES, true), open(DATES, true)]);
      expect(pages.map((page) => page.readAt)).toEqual([now, now]);
    });
    expect(spent).toBe(6);
  });

  it('reads older days when they are opened, once', async () => {
    google.days.push(day('campaign', '11', '2026-05-10', [40, 100, 4, 1]));
    await open();
    expect(numbers().from).toBe('2026-09-04');
    const old = range('2026-05-01', '2026-05-31');
    let page = await open(old).finally(() => {});
    expect(page).toMatchObject({ savedFrom: null, totals: { spend: 40 }, notice: null });
    // Google is asked for 180 days at once, so the months around it are there too.
    expect(numbers().from).toBe('2026-03-08');
    expect(google.queries).toHaveLength(9);
    expect(await cost(() => open(range('2026-04-01', '2026-04-30')))).toBe(0);

    wait(HOUR);
    // Too old for Google: nothing is asked, and that is said.
    expect(await cost(async () => (page = await open(range('2023-01-01', '2023-01-31'))))).toBe(0);
    expect(page.savedFrom).toBe('2026-03-08');
    expect(page.notice).toContain('37 months');

    page = await open(range('2020-01-01', '2023-12-31'));
    // 37 months: five pieces of three operations.
    expect(numbers().from).toBe('2023-11-04');
    expect(google.queries).toHaveLength(9 + 5 * 3);
    expect(page.savedFrom).toBe('2023-11-04');
    expect(page.notice).toContain('37 months');
    // Reading old days does not make the newest ones look newer.
    expect(page.readAt).toBe(NOW.toISOString());
    expect(await cost(() => open(range('2020-01-01', '2023-12-31')))).toBe(0);
  });

  it('says which days are missing when they could not be read', async () => {
    await open();
    google.before = (query) =>
      query.includes('segments.date') ? new Response('{}', { status: 500 }) : null;
    const page = await open(range('2026-08-01', '2026-12-03'));
    expect(page.savedFrom).toBe('2026-09-04');
    expect(page.notice).toContain('saved from 4 Sept 2026 only');
    expect(page.totals.spend).toBe(270.5);
    // Not again on every open.
    expect(await cost(() => open(range('2026-08-01', '2026-12-03')))).toBe(0);
  });
});

describe('limits and failures', () => {
  it('keeps the saved numbers when Google fails, with a reason that has no token in it', async () => {
    await open();
    wait(HOUR);
    google.before = () =>
      new Response(JSON.stringify({ error: { message: 'Broken for secret-token' } }), {
        status: 500,
      });
    const page = await open(DATES, true);
    expect(page.totals.spend).toBe(270.5);
    expect(page.readAt).toBe(NOW.toISOString());
    expect(page.notice).toContain('Google Ads: Broken for [hidden]');
    expect(JSON.stringify(saved.rows)).not.toContain('secret-token');

    google.before = () => Promise.reject(new TypeError('fetch failed'));
    wait(HOUR);
    expect((await open(DATES, true)).notice).toContain('The connection to Google failed.');
  });

  it('does not take half an answer for a whole one', async () => {
    await open();
    wait(HOUR);
    google.before = (query) =>
      new Response(
        JSON.stringify([
          { results: google.answer(query).slice(0, 1) },
          { error: { code: 503, message: 'Unavailable' } },
        ])
      );
    const page = await open(DATES, true);
    expect(page.totals.spend).toBe(270.5);
    expect(page.notice).toContain('Unavailable');
  });

  it('asks nothing until the time that Google gave, not even in the job', async () => {
    await open();
    wait(4 * HOUR);
    google.before = () => refusal('RESOURCE_EXHAUSTED', '3600s');
    const page = await open(DATES, true);
    expect(page.totals.spend).toBe(270.5);
    expect(page.notice).toContain('can be asked again in 60 minutes');
    google.before = () => null;
    accounts.rows.push(account('other', { googleCustomerId: '5555555555' }));
    wait(59 * 60_000);
    expect(await cost(() => open(DATES, true))).toBe(0);
    expect(await cost(() => googleAdsReport(scope, ID, DATES, 'keywords').catch(() => {}))).toBe(0);
    expect(await cost(syncGoogleAds)).toBe(0);
    wait(2 * 60_000);
    expect(await cost(() => open(DATES, true))).toBe(6);
  });

  it('waits for the next day of Google, or two minutes for a short limit', async () => {
    google.before = () => refusal('RESOURCE_EXHAUSTED');
    await expect(open()).rejects.toMatchObject({ status: 429 });
    // Midnight in Los Angeles.
    expect(store.get('gads:stop')).toBe('2026-12-03T08:00:00.000Z');
    store.clear();
    saved.rows.length = 0;
    google.before = () => refusal('RESOURCE_TEMPORARILY_EXHAUSTED');
    await expect(open()).rejects.toMatchObject({ status: 429 });
    expect(store.get('gads:stop')).toBe(new Date(+NOW + 120_000).toISOString());
  });

  it('waits 15 minutes when nothing says that the limit of the day is reached', async () => {
    const wait = (...details: object[]) => {
      const until = quotaWait(429, { error: { code: 429, details } }, NOW)?.until;
      return (+until! - +NOW) / 60_000;
    };
    expect(quotaWait(429, null, NOW)?.until).toEqual(new Date(+NOW + 15 * 60_000));
    expect(wait()).toBe(15);
    expect(wait({ errors: [{ message: 'Slow down' }] })).toBe(15);
    expect(wait({ retryDelay: '60s' })).toBe(1);
    expect(wait({ errors: [{ errorCode: { quotaError: 'RESOURCE_EXHAUSTED' } }] })).toBe(90);
    expect(quotaWait(403, { error: { code: 403 } }, NOW)).toBeNull();
  });

  it('asks a refused account once in 5 minutes, also when it was never read', async () => {
    google.before = () =>
      new Response(JSON.stringify({ error: { message: 'No permission' } }), { status: 403 });
    const table = () => googleAdsReport(scope, ID, DATES, 'devices');
    for (const work of [() => open(), () => open(DATES, true), table]) {
      wait(HOUR);
      expect(await cost(() => work().catch(() => {}))).toBeGreaterThan(0);
      expect(await cost(() => expect(work()).rejects.toThrow('Google Ads: No permission'))).toBe(0);
    }
    wait(HOUR);
    // A report opens several periods at once.
    const all = [DATES, range('2026-11-01', '2026-11-30')].map((dates) => open(dates));
    expect(await cost(() => Promise.allSettled(all))).toBe(6);
    google.before = () => null;
    wait(60_000);
    expect(await cost(() => open().catch(() => {}))).toBe(0);
    // Not after a new sign-in: that is what the reason may have asked for.
    Object.assign(accounts.rows[0].connection as object, { lastSyncedAt: new Date() });
    expect(await cost(() => open())).toBe(6);
  });

  it('works without Redis', async () => {
    const get = vi.spyOn(redis, 'get').mockRejectedValue(new Error('down'));
    const incr = vi.spyOn(redis, 'incr').mockRejectedValue(new Error('down'));
    expect((await open()).totals.spend).toBe(270.5);
    get.mockRestore();
    incr.mockRestore();
  });
});

describe('the job', () => {
  it('stops at 80 percent of the day, and leaves the rest to people', async () => {
    store.set('gads:ops:2026-12-02', '2304');
    expect(await cost(syncGoogleAds)).toBe(0);
    expect(await cost(() => open())).toBe(6);
    store.set('gads:ops:2026-12-02', '2303');
    wait(4 * HOUR);
    // A new day of Google has begun, so its own count.
    expect(await cost(syncGoogleAds)).toBe(3);
  });

  it('costs 36 operations a day for an account with spend, 6 for a quiet one', async () => {
    await syncGoogleAds();
    const day2 = await cost(async () => {
      for (let i = 0; i < 8; i++) {
        wait(3 * HOUR);
        await syncGoogleAds();
      }
    });
    expect(day2).toBe(8 * 3 + 4 * 3);

    wait(20 * 24 * HOUR);
    await syncGoogleAds();
    const quiet = await cost(async () => {
      for (let i = 0; i < 8; i++) {
        wait(3 * HOUR);
        await syncGoogleAds();
      }
    });
    expect(quiet).toBe(6);
  });

  it('reads 90 days first, two days after that, 30 once a day and 90 once a week', async () => {
    const windows = () =>
      google.queries
        .splice(0)
        .filter((query) => query.includes('FROM campaign WHERE segments'))
        .map((query) => query.match(/'([\d-]+)' AND/)![1]);
    await syncGoogleAds();
    expect(windows()).toEqual(['2026-09-04']);
    wait(3 * HOUR);
    await syncGoogleAds();
    expect(windows()).toEqual(['2026-12-02']);
    // 3 December ends in India at 18:30 UTC.
    wait(15 * HOUR);
    await syncGoogleAds();
    expect(windows()).toEqual(['2026-11-05']);
    // Down for 60 days: nothing in between may stay empty.
    saved.rows[0].readAt = new Date('2026-10-10T06:30:00.000Z');
    wait(3 * HOUR);
    await syncGoogleAds();
    expect(windows()).toEqual(['2026-10-09']);
    wait(7 * 24 * HOUR);
    await syncGoogleAds();
    expect(windows()).toEqual(['2026-09-12']);
    expect(numbers().from).toBe('2026-09-04');
  });

  it('goes on after an account that Google refuses, oldest numbers first', async () => {
    accounts.rows.push(
      account('closed', { googleCustomerId: '1', status: 'CANCELED' }),
      account('new', { googleCustomerId: '2' })
    );
    await open();
    wait(3 * HOUR);
    google.before = () => null;
    const fetchAll = google.fetch;
    const order: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        const id = /customers\/(\d+)\//.exec(url)![1];
        order.push(id);
        return id === '1' ? new Response('{}', { status: 403 }) : fetchAll(url, init);
      })
    );
    expect(await syncGoogleAds()).toEqual({ read: 3, stopped: false });
    expect([...new Set(order)]).toEqual(['1', '2', ID]);
    // A closed account is tried once a day.
    order.length = 0;
    wait(3 * HOUR);
    await syncGoogleAds();
    expect(order).not.toContain('1');
  });
});

describe('an open account that Google refuses', () => {
  const refuse = (status = 403) => {
    google.before = () => new Response('{}', { status });
  };
  /** The operations of the job in 24 hours. */
  const oneDay = () =>
    cost(async () => {
      for (let i = 0; i < 8; i++) {
        wait(3 * HOUR);
        await syncGoogleAds();
      }
    });

  it('is tried once a day, whether it was read before or not', async () => {
    refuse();
    await syncGoogleAds();
    expect(await oneDay()).toBe(6);
    google.before = () => null;
    await oneDay();
    expect(await oneDay()).toBe(36);
    refuse();
    // Until the day has ended it can still be something short.
    await oneDay();
    expect(await oneDay()).toBe(6);
  });

  it('is read by the next job after something short, for a day and a half', async () => {
    await syncGoogleAds();
    // Until the day has ended in India and Google.
    wait(15 * HOUR);
    for (const fail of [
      () => new Response('{}', { status: 503 }),
      () => Promise.reject(new TypeError('fetch failed')),
    ]) {
      google.before = fail;
      await syncGoogleAds();
      google.before = () => null;
      wait(3 * HOUR);
      expect(await cost(syncGoogleAds)).toBeGreaterThan(0);
      expect(saved.rows[0]).toMatchObject({ readAt: new Date(), lastError: null });
      wait(24 * HOUR);
    }
    // A clear no counts for the whole day.
    refuse();
    await syncGoogleAds();
    expect(saved.rows[0].lastError).toMatch(/^Refused by Google Ads:/);
    google.before = () => null;
    wait(3 * HOUR);
    expect(await cost(syncGoogleAds)).toBe(0);
    wait(24 * HOUR);
    await syncGoogleAds();
    // Down for days: from then on once a day.
    google.before = () => new Response('{}', { status: 503 });
    await oneDay();
    await oneDay();
    expect(await oneDay()).toBe(6);
  });

  it('stops before the next call when the worker stops, and goes on in the next one', async () => {
    accounts.rows.push(account('second', { googleCustomerId: '2' }));
    google.before = () => {
      setStopping(true);
      return null;
    };
    const spent = await cost(syncGoogleAds);
    setStopping(false);
    // The calls that were on their way together.
    expect(spent).toBeLessThanOrEqual(6);
    expect(saved.rows.every((row) => row.lockedUntil === null)).toBe(true);
    google.before = () => null;
    expect(await cost(syncGoogleAds)).toBeGreaterThanOrEqual(6);
    expect(saved.rows).toHaveLength(2);
    expect(saved.rows.every((row) => row.readAt !== null)).toBe(true);
  });

  it('is tried by the next job after a new sign-in', async () => {
    refuse();
    await syncGoogleAds();
    wait(3 * HOUR);
    expect(await cost(syncGoogleAds)).toBe(0);
    google.before = () => null;
    Object.assign(accounts.rows[0].connection as object, { lastSyncedAt: new Date() });
    wait(3 * HOUR);
    expect(await cost(syncGoogleAds)).toBe(6);
  });

  it('is read by the next job when only a limit stopped it', async () => {
    google.before = () => refusal('RESOURCE_EXHAUSTED', '3600s');
    await syncGoogleAds();
    google.before = () => null;
    wait(3 * HOUR);
    expect(await cost(syncGoogleAds)).toBe(6);
  });
});

describe('changes and accounts that go', () => {
  it('keeps a status that was set here while a read was running', async () => {
    await open();
    wait(HOUR);
    google.before = async (query) => {
      if (query.includes('campaign_budget')) {
        wait(1_000);
        await googleEntityChanged('acc', 'campaign', '11', { status: 'PAUSED' });
      }
      return null;
    };
    expect((await open(DATES, true)).campaigns[0].status).toBe('PAUSED');
    google.before = () => null;
    wait(HOUR);
    expect((await open(DATES, true)).campaigns[0].status).toBe('ACTIVE');
  });

  it('gives nothing of an account outside the scope, and asks nothing', async () => {
    await open();
    const foreign = { organizationId: 'org-1', customerIds: ['client-b'] };
    google.queries.length = 0;
    await expect(googleAdsService.overview(foreign, ID, DATES)).rejects.toMatchObject({
      status: 404,
    });
    await expect(googleAdsReport(foreign, ID, DATES, 'keywords')).rejects.toMatchObject({
      status: 404,
    });
    expect(google.queries).toEqual([]);
  });

  it('forgets the saved answers when the login is disconnected', async () => {
    await open();
    await googleAdsReport(scope, ID, DATES, 'keywords');
    expect(saved.rows.length).toBeGreaterThan(1);
    await googleAdsService.disconnect('org-1');
    expect(saved.rows).toEqual([]);
  });
});
