import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const queue = vi.hoisted(() => ({ upsertJobScheduler: vi.fn(), add: vi.fn(), close: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({
  after: () => {
    throw new Error('A background job has no response to wait for.');
  },
}));
vi.mock('bullmq', () => ({
  Worker: class {
    on = vi.fn();
    close = vi.fn();
  },
  Queue: class {
    upsertJobScheduler = queue.upsertJobScheduler;
    add = queue.add;
    close = queue.close;
  },
}));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (value: string) => value }));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_GRAPH_VERSION: 'v1', META_APP_SECRET: '' }),
}));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { tokenExpired: vi.fn(async () => undefined) },
}));
vi.mock('@/shared/lib/prisma', async () => ({
  prisma: (await import('./ads-db.fixture')).fakeAdsDb(),
}));

import { prisma } from '@/shared/lib/prisma';
import { notificationService } from '../notifications/notification.service';
import { clearDb, type FakeAdsDb } from './ads-db.fixture';
import { fakeMeta, metaError } from './ads-meta.fixture';
import { daysToRead, forgetRefusals, oldestDay, toDailyRow } from './ads-sync';
import { queueRangeRead } from './ads.queue';
import { readOlderDays, startAdsWorker, syncInsights, syncStructure } from './ads.worker';

const db = prisma as unknown as FakeAdsDb;
const NOW = new Date('2026-12-03T10:00:00.000+05:30');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let meta: ReturnType<typeof fakeMeta>;

const addAccount = (id: string, over: Record<string, unknown> = {}) =>
  db.adAccount.create({
    data: { id, externalId: `act_${id}`, accessTokenEncrypted: 'token', ...over },
  });
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const entity = (id: string) => db.adEntity.rows.find((row) => row.externalId === id)!;
const saved = (key: string, accountId = '1') =>
  db.socialSavedAnswer.rows.find((row) => row.key === key && row.accountId === accountId)!;
const numbers = () => saved('numbers').payload as Record<string, string | null>;
const state = (kind: string) => db.socialSyncState.rows.find((row) => row.kind === kind);
/** "days, last day" of every insights read since the last look; one entry for the four levels. */
const reads = () => [
  ...new Set(
    meta.calls
      .splice(0)
      .filter(({ path }) => path.endsWith('/insights'))
      .map(({ params }) => {
        const { since, until } = JSON.parse(params.time_range);
        return `${(Date.parse(until) - Date.parse(since)) / DAY + 1} to ${until}`;
      })
  ),
];

beforeEach(async () => {
  vi.clearAllMocks();
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  clearDb(db);
  meta = fakeMeta();
  await addAccount('1');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('campaigns, ad sets and ads', () => {
  const learning = (info: unknown) => {
    meta.lists.adsets[0].learning_stage_info = info;
  };

  it('saves what the page shows in three calls, and nothing else of Meta', async () => {
    await syncStructure();
    expect(meta.calls).toHaveLength(3);
    expect(entity('10')).toMatchObject({
      level: 'campaign',
      status: 'ACTIVE',
      objective: 'OUTCOME_LEADS',
      dailyBudget: null,
      details: {
        v: 1,
        lifetimeBudget: 1000000,
        startsAt: '2026-11-20',
        endsAt: '2026-12-31',
        bidStrategy: 'Highest volume',
      },
      readAt: NOW,
    });
    expect(entity('20')).toMatchObject({ parentId: '10', dailyBudget: '30050' });
    expect(entity('31')).toMatchObject({
      parentId: '20',
      details: { v: 1, campaignId: '10', creative: { headline: 'Title 31' } },
    });
    expect(saved('structure').payload).toEqual({
      listedAt: {
        campaign: NOW.toISOString(),
        adset: NOW.toISOString(),
        ad: NOW.toISOString(),
      },
    });
  });

  it('cuts long texts, and drops a picture address that is too long', async () => {
    meta.lists.ads[0].creative = {
      title: 'T'.repeat(300),
      body: 'B'.repeat(3000),
      thumbnail_url: `https://x/${'p'.repeat(2048)}`,
    };
    meta.lists.ads[0].name = 'N'.repeat(400);
    meta.lists.adsets[0].targeting = {
      geo_locations: { countries: Array.from({ length: 80 }, (_, index) => `C${index}`) },
    };
    await syncStructure();
    const { name, details } = entity('32') as { name: string; details: never };
    const creative = (details as { creative: Record<string, string | null> }).creative;
    expect(name).toHaveLength(191);
    expect(creative.thumbnailUrl).toBeNull();
    expect([creative.headline?.length, creative.primaryText?.length]).toEqual([255, 2000]);
    expect(entity('20').details).toMatchObject({ targeting: { locations: { length: 50 } } });
  });

  it('cuts between two emojis, and saves the others when one row is refused', async () => {
    const flags = '😀'.repeat(300);
    meta.lists.ads[0].name = flags;
    meta.lists.ads[0].creative = { title: `T${flags}`, body: `half ${flags.slice(0, 1)}` };
    await syncStructure();
    const { name, details } = entity('32') as { name: string; details: never };
    expect(name).toBe('😀'.repeat(191));
    const text = JSON.stringify(details);
    expect(text).toContain(`"T${'😀'.repeat(254)}"`);
    expect(text).not.toContain('\\ud83d');

    const { updateMany } = db.adEntity;
    vi.spyOn(db.adEntity, 'updateMany').mockImplementation(async (args) => {
      if (args.where?.externalId === '32' && args.data.details) throw new Error('Incorrect string');
      return updateMany.call(db.adEntity, args);
    });
    pass(HOUR);
    meta.lists.ads[0].effective_status = 'ACTIVE';
    await syncStructure();
    expect(entity('31').readAt).toEqual(new Date());
    // Still on the page, with what could be saved.
    expect(entity('32')).toMatchObject({ status: 'ACTIVE', readAt: new Date() });
    expect(saved('structure')).toMatchObject({ lastError: null });
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('Could not save ad 32'),
      expect.anything()
    );
    // No database at all: this read does not count.
    vi.spyOn(db.adEntity, 'updateMany').mockRejectedValue(new Error('gone'));
    const { listedAt } = saved('structure').payload as { listedAt: unknown };
    pass(HOUR);
    await syncStructure();
    expect(saved('structure').payload).toEqual({ listedAt });
    vi.restoreAllMocks();
  });

  it('stores the learning state of an ad set only', async () => {
    learning({ status: 'LEARNING', last_sig_edit_ts: 1766534400, conversions: 3 });
    await syncStructure();
    expect(entity('20')).toMatchObject({
      learningStatus: 'LEARNING',
      learningSince: new Date(1766534400_000),
    });
    expect(entity('10').learningStatus).toBeNull();
    // Missing or odd: the old state does not stick. A time in milliseconds is not stored.
    for (const odd of [undefined, 'soon', { status: 'NEW' }]) {
      learning({ status: 'LEARNING' });
      pass(HOUR);
      await syncStructure();
      learning(odd);
      pass(HOUR);
      await syncStructure();
      expect(entity('20')).toMatchObject({ learningStatus: null, learningSince: null });
    }
    learning({ status: 'SUCCESS', last_sig_edit_ts: 1766534400_000 });
    pass(HOUR);
    await syncStructure();
    expect(entity('20')).toMatchObject({ learningStatus: 'SUCCESS', learningSince: null });
  });

  it('asks again without the learning state when Meta refuses it', async () => {
    learning({ status: 'LEARNING' });
    await syncStructure();
    const refuse = (code: number) => {
      meta.instead = ({ params }) =>
        params.fields.includes('learning_stage_info') ? metaError(code, 'no') : undefined;
    };
    // A passing failure keeps the stored state; a field that Meta does not know clears it.
    refuse(1);
    pass(HOUR);
    await syncStructure();
    expect(entity('20')).toMatchObject({ learningStatus: 'LEARNING', readAt: new Date() });
    refuse(100);
    pass(HOUR);
    await syncStructure();
    expect(entity('20')).toMatchObject({ learningStatus: null, readAt: new Date() });
  });
});

describe('a limit or a broken login of one account', () => {
  it('stops that account for as long as Meta says, and no other', async () => {
    await addAccount('2');
    const usage = JSON.stringify({ x: [{ estimated_time_to_regain_access: 45 }] });
    meta.instead = ({ path }) =>
      path.startsWith('act_1/')
        ? metaError(4, 'too many calls', { 'x-business-use-case-usage': usage })
        : undefined;
    await syncStructure();
    expect(saved('structure').blockedUntil).toEqual(new Date(Date.now() + 45 * 60_000));
    expect(saved('structure', '2').blockedUntil).toBeNull();
    meta.calls.length = 0;
    await syncInsights();
    expect(meta.calls.some(({ path }) => path.startsWith('act_1/'))).toBe(false);
    expect(meta.calls.length).toBeGreaterThan(0);
    pass(46 * 60_000);
    meta.instead = null;
    await syncStructure();
    expect(saved('structure')).toMatchObject({ blockedUntil: null, readAt: new Date() });
  });

  it('waits 30 minutes when Meta names no time', async () => {
    meta.instead = () => metaError(17, 'limit');
    await syncStructure();
    expect(saved('structure').blockedUntil).toEqual(new Date(Date.now() + 30 * 60_000));
  });

  it('notes an expired login and tells the workspace once', async () => {
    meta.instead = () => metaError(190, 'expired');
    await syncStructure();
    await syncInsights();
    expect(db.adAccount.rows[0].refreshNeeded).toBe(true);
    expect(notificationService.tokenExpired).toHaveBeenCalledTimes(1);
    meta.instead = null;
    await syncStructure();
    expect(db.adAccount.rows[0].refreshNeeded).toBe(false);
  });

  it('asks nothing for an account without a login or one that Meta closed', async () => {
    db.adAccount.rows[0].accessTokenEncrypted = null;
    await addAccount('2', { status: 2 });
    await syncStructure();
    await syncInsights();
    expect(meta.calls).toHaveLength(0);
  });
});

describe('the numbers per day', () => {
  it('reads 90 days once in three pieces, then today and yesterday, and 28 days once a day', async () => {
    await syncInsights();
    expect(meta.calls).toHaveLength(12);
    expect(reads()).toEqual(['30 to 2026-12-03', '30 to 2026-11-03', '30 to 2026-10-04']);
    expect(numbers()).toEqual({
      from: '2026-09-05',
      longAt: NOW.toISOString(),
      newestAt: NOW.toISOString(),
    });
    for (const kind of ['ads.insights', 'ads.ecommerce.backfill']) {
      expect(state(kind)).toMatchObject({ backfillDoneAt: NOW, lastSuccessAt: NOW });
    }
    pass(HOUR);
    await syncInsights();
    expect(reads()).toEqual(['2 to 2026-12-03']);
    expect(state('ads.insights')).toMatchObject({
      backfillDoneAt: NOW,
      lastSuccessAt: new Date(),
    });
    pass(DAY);
    await syncInsights();
    expect(reads()).toEqual(['28 to 2026-12-04']);
  });

  it('saves every level once, and changes only what is different', async () => {
    await syncInsights();
    const count = () =>
      ['account', 'campaign', 'adset', 'ad'].map(
        (level) => db.adInsightDaily.rows.filter((row) => row.level === level).length
      );
    expect(count()).toEqual([3, 3, 3, 4]);
    const row = () =>
      db.adInsightDaily.rows.find((one) => one.entityId === '32' && one.spend === '49.50')!;
    // The page counts a pixel lead as a lead, so the saved day does too.
    expect(row()).toMatchObject({
      leads: 1,
      linkClicks: 8,
      landingPageViews: 5,
      outboundClicks: 0,
    });
    row().linkClicks = null;
    const update = vi.spyOn(db.adInsightDaily, 'update');
    pass(HOUR);
    await syncInsights();
    expect(count()).toEqual([3, 3, 3, 4]);
    // 1 December is not read again after an hour.
    expect(update).not.toHaveBeenCalled();
    pass(DAY);
    await syncInsights();
    expect(update).toHaveBeenCalledTimes(1);
    expect(row()).toMatchObject({ linkClicks: 8, fetchedAt: new Date() });
    expect(new Set(db.adInsightDaily.rows.map((one) => Number(one.fetchedAt))).size).toBe(1);
  });

  it('closes the hole after a login that was broken for weeks', async () => {
    await syncInsights();
    reads();
    pass(40 * DAY);
    await syncInsights();
    expect(reads()).toEqual(['30 to 2027-01-12', '11 to 2026-12-13']);
    expect(numbers().from).toBe('2026-09-05');
    expect(state('ads.insights')).toMatchObject({ backfillDoneAt: NOW });
    pass(120 * DAY);
    await syncInsights();
    // More than 90 days are missing: what was before them does not count any more.
    expect(numbers().from).toBe('2027-02-12');
    expect(state('ads.insights')).toMatchObject({ backfillDoneAt: new Date() });
    expect([null, '2026-12-03', '2026-12-01', '2026-06-01'].map((day) =>
      daysToRead(day, '2026-12-03', 2)
    )).toEqual([90, 2, 3, 90]); // prettier-ignore
  });

  it('keeps the pieces it has when Meta stops in the middle, and calls it complete only at the end', async () => {
    meta.instead = ({ params }) =>
      params.time_range?.includes('2026-10-04') ? metaError(2, 'later') : undefined;
    await syncInsights();
    expect(numbers().from).toBe('2026-10-05');
    expect(state('ads.insights')).toBeUndefined();
    meta.instead = null;
    reads();
    pass(HOUR);
    await syncInsights();
    // What Meta refused is not asked every hour.
    expect(reads()).toEqual(['2 to 2026-12-03']);
    pass(5 * HOUR);
    await syncInsights();
    expect(reads()).toEqual(['2 to 2026-12-03', '30 to 2026-10-04']);
    expect(state('ads.insights')).toMatchObject({ backfillDoneAt: new Date() });
  });

  it('asks for smaller pages, then for fewer days, when Meta finds it too much', async () => {
    await syncInsights();
    reads();
    pass(25 * HOUR);
    const limits: string[] = [];
    meta.instead = ({ params }) => {
      if (!params.time_range || params.level !== 'ad') return undefined;
      limits.push(params.limit);
      const { since, until } = JSON.parse(params.time_range);
      const days = (Date.parse(until) - Date.parse(since)) / DAY + 1;
      return days > 14 ? metaError(1, 'Please reduce the amount of data') : undefined;
    };
    await syncInsights();
    expect(limits).toEqual(['500', '100', '500', '500']);
    expect(reads()).toEqual(['28 to 2026-12-04', '14 to 2026-12-04', '14 to 2026-11-20']);
    expect(numbers().longAt).toBe(new Date().toISOString());
  });

  it('asks for fewer days whatever way Meta says that it is too much', async () => {
    await syncInsights();
    for (const [code, subcode] of [
      [100, 1487534],
      [2, undefined],
    ]) {
      pass(25 * HOUR);
      const fields: string[] = [];
      meta.instead = ({ params }) => {
        if (!params.time_range || params.level !== 'ad') return undefined;
        fields.push(params.fields);
        const { since, until } = JSON.parse(params.time_range);
        return Date.parse(until) - Date.parse(since) > 13 * DAY
          ? metaError(code!, 'Too much', undefined, subcode)
          : undefined;
      };
      await syncInsights();
      expect(numbers().newestAt).toBe(new Date().toISOString());
      // It is no word about a field, so none is left out.
      expect(fields.every((asked) => asked.includes('inline_link_clicks'))).toBe(true);
    }
  });

  it('saves the levels that came when one is refused, and does not call that complete', async () => {
    await syncInsights();
    const before = { ...numbers() };
    pass(HOUR);
    meta.days = meta.days.map((row) => (row.day === '2026-12-03' ? { ...row, spend: 210 } : row));
    let asked = 0;
    meta.instead = ({ params }) => {
      if (params.level !== 'ad') return undefined;
      asked += 1;
      return metaError(2, 'later');
    };
    await syncInsights();
    const spend = (level: string) =>
      db.adInsightDaily.rows.find(
        (row) => row.level === level && +(row.date as Date) === Date.parse('2026-12-03')
      )!.spend;
    expect([spend('campaign'), spend('ad')]).toEqual(['210.00', '200.00']);
    // Two days, then the newest one alone: there it ends.
    expect(asked).toBe(2);
    expect(numbers()).toEqual(before);
    expect(saved('numbers').lastError).toContain('Meta');
    expect(state('ads.insights')).toMatchObject({ lastSuccessAt: NOW });
  });

  it('asks once or twice when Meta shuts the account, and notes that where it is the login', async () => {
    await syncInsights();
    const account = db.adAccount.rows[0];
    for (const [code, subcode, calls, noted] of [
      [17, undefined, 1, false],
      [190, undefined, 1, true],
      // Not one of the kinds that a dead token has.
      [190, 459, 1, true],
      // "Unsupported get request. Object does not exist, or no permission".
      [100, 33, 1, true],
      // With the newer fields, then without them.
      [100, undefined, 2, false],
      [10, undefined, 2, false],
    ] as const) {
      pass(25 * HOUR);
      meta.calls.length = 0;
      meta.instead = () => metaError(code, 'no', undefined, subcode);
      await syncInsights();
      expect([code, subcode, meta.calls.length]).toEqual([code, subcode, calls]);
      expect(account.refreshNeeded).toBe(noted);
      account.refreshNeeded = false;
    }
  });

  it('asks for old days again in an hour after a broken connection, and at once after a reconnect', async () => {
    const old = (answer: () => Response) => {
      meta.instead = ({ params }) =>
        params.time_range?.includes('2026-10-04') ? answer() : undefined;
    };
    old(() => {
      throw new TypeError('fetch failed');
    });
    await syncInsights();
    expect(numbers()).toMatchObject({ from: '2026-10-05' });
    expect(numbers()).not.toHaveProperty('backFailedAt');
    pass(HOUR);
    old(() => metaError(100, 'No data for these days'));
    reads();
    await syncInsights();
    expect(reads()).toEqual(['2 to 2026-12-03', '30 to 2026-10-04']);
    expect(numbers()).toHaveProperty('backFailedAt');
    pass(HOUR);
    meta.instead = null;
    await syncInsights();
    expect(reads()).toEqual(['2 to 2026-12-03']);
    await forgetRefusals(['1']);
    pass(HOUR);
    await syncInsights();
    expect(reads()).toEqual(['2 to 2026-12-03', '30 to 2026-10-04']);
    expect(numbers().from).toBe('2026-09-05');
  });

  it('counts the newest days when an old one is refused, today and after a new version', async () => {
    const refuseOld = (from: string) => {
      meta.instead = ({ params }) => {
        if (!params.time_range) return undefined;
        const { since, until } = JSON.parse(params.time_range);
        return since <= from && until >= from ? metaError(2, 'No data for this day') : undefined;
      };
    };
    // As the last version left it: read an hour ago, complete for 90 days, no "sync/numbers".
    const done = new Date(Date.now() - 30 * DAY);
    await db.socialSyncState.create({
      data: {
        organizationId: 'org',
        adAccountId: '1',
        kind: 'ads.insights',
        lastSuccessAt: new Date(Date.now() - HOUR),
        backfillDoneAt: done,
      },
    });
    refuseOld('2026-10-20');
    await syncInsights();
    expect(numbers()).toMatchObject({ from: '2026-11-04', newestAt: NOW.toISOString() });
    expect(state('ads.insights')).toMatchObject({ lastSuccessAt: NOW, backfillDoneAt: done });
    expect(saved('numbers').lastError).toBeNull();
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to sync insights for act_1'),
      expect.anything()
    );
    // Every hour goes on, and does not ask for the old days again.
    reads();
    pass(HOUR);
    await syncInsights();
    expect(reads()).toEqual(['2 to 2026-12-03']);
    expect(state('ads.insights')).toMatchObject({ lastSuccessAt: new Date() });
    // The same for a day inside the 28 of every day.
    refuseOld('2026-11-20');
    pass(DAY);
    await syncInsights();
    expect(reads()).toContain('2 to 2026-12-04');
    expect(numbers().newestAt).toBe(new Date().toISOString());
    expect(state('ads.insights')).toMatchObject({ lastSuccessAt: new Date() });
  });

  it('does not say "up to date" while days between the last version and this one are missing', async () => {
    const before = new Date(Date.now() - 40 * DAY);
    await db.socialSyncState.create({
      data: {
        organizationId: 'org',
        adAccountId: '1',
        kind: 'ads.insights',
        lastSuccessAt: before,
        backfillDoneAt: before,
      },
    });
    meta.instead = ({ params }) =>
      params.time_range?.includes('2026-11-03') ? metaError(2, 'later') : undefined;
    await syncInsights();
    expect(numbers().from).toBe('2026-11-04');
    expect(state('ads.insights')).toMatchObject({ lastSuccessAt: before });
  });

  it('keeps link clicks when a later read comes without them, and falls back only for good', async () => {
    await syncInsights();
    const row = () =>
      db.adInsightDaily.rows.find((one) => one.entityId === '32' && one.linkClicks === 90)!;
    expect(row()).toMatchObject({ spend: '200.00' });
    meta.days = meta.days.map((day) => (day.day === '2026-12-03' ? { ...day, spend: 210 } : day));
    const plain: number[] = [];
    const refuse = (code: number) => {
      meta.instead = ({ params }) => {
        if (params.level !== 'ad') return undefined;
        if (params.fields.includes('video_p25')) return metaError(code, 'no');
        plain.push(code);
        return undefined;
      };
    };
    refuse(2);
    pass(HOUR);
    await syncInsights();
    expect(plain).toEqual([]);
    for (const code of [100, 10]) {
      refuse(code);
      pass(HOUR);
      await syncInsights();
    }
    expect(plain).toEqual([100, 10]);
    expect(row()).toMatchObject({ spend: '210.00', linkClicks: 90, landingPageViews: 70 });
  });

  it('reads again 15 minutes after a restart in the middle of the first read', async () => {
    // The process is gone: its answer never comes.
    meta.instead = () => new Promise<never>(() => undefined);
    void syncInsights();
    await vi.waitFor(() => expect(meta.calls.length).toBeGreaterThan(0));
    meta.instead = null;
    reads();
    pass(14 * 60_000);
    await syncInsights();
    expect(reads()).toEqual([]);
    pass(2 * 60_000);
    await syncInsights();
    expect(numbers().from).toBe('2026-09-05');
  });

  it('still saves the old numbers when Meta refuses a new field', async () => {
    meta.instead = ({ params }) =>
      params.fields.includes('video_p25') ? metaError(100, 'nonexisting field') : undefined;
    await syncInsights();
    expect(db.adInsightDaily.rows[0]).toMatchObject({ spend: '149.50', linkClicks: null });
  });

  it('reads an account without spend and without a running ad once a day', async () => {
    meta.days = [];
    meta.lists.ads.forEach((ad) => (ad.effective_status = 'PAUSED'));
    await syncStructure();
    await syncInsights();
    reads();
    for (let hour = 0; hour < 5; hour += 1) {
      pass(HOUR);
      await syncInsights();
    }
    expect(reads()).toEqual([]);
    // An ad that is turned on in Meta counts at once.
    meta.lists.ads[0].effective_status = 'ACTIVE';
    await syncStructure();
    await syncInsights();
    expect(reads()).toEqual(['2 to 2026-12-03']);
  });

  it('reads the periods of this week again once a day, not older ones', async () => {
    await syncInsights();
    const period = (key: string, openedAt: Date) =>
      db.socialSavedAnswer.create({
        data: {
          organizationId: 'org',
          provider: 'meta_ads',
          accountId: '1',
          kind: 'period',
          key,
          openedAt,
          createdAt: openedAt,
        },
      });
    await period('last_7d', new Date());
    await period('2026-01-01_2026-01-31', new Date());
    await period('last_30d', new Date(Date.now() - 10 * DAY));
    pass(25 * HOUR);
    reads();
    await syncInsights();
    expect(reads()).toEqual(['28 to 2026-12-04', '7 to 2026-12-04']);
    expect(saved('last_7d').payload).toMatchObject({
      until: '2026-12-04',
      account: { reach: 5200 },
    });
  });

  it('counts the first kind of lead that is there', () => {
    const actions = [
      { action_type: 'offsite_conversion.fb_pixel_lead', value: '4' },
      { action_type: 'lead', value: '6' },
    ];
    expect(toDailyRow({ actions }, true)).toMatchObject({ leads: 6, linkClicks: 0 });
    expect(toDailyRow({ actions: actions.slice(0, 1) }, false)).toMatchObject({
      leads: 4,
      linkClicks: null,
    });
  });
});

describe('older days', () => {
  it('reads 30 days at a time back to the wanted day, and at most 37 months', async () => {
    await syncInsights();
    reads();
    await readOlderDays({ adAccountId: '1', since: '2026-07-20' });
    expect(reads()).toEqual(['30 to 2026-09-04', '17 to 2026-08-05']);
    expect(numbers()).toMatchObject({ from: '2026-07-20', newestAt: NOW.toISOString() });
    await readOlderDays({ adAccountId: '1', since: '2026-08-15' });
    expect(reads()).toEqual([]);
    await readOlderDays({ adAccountId: '1', since: '2001-01-01' });
    expect(numbers().from).toBe('2023-11-04');
  });

  it('stops before the next call when the worker is stopped, and is given to the next one', async () => {
    await syncInsights();
    await addAccount('2');
    const worker = await startAdsWorker();
    reads();
    meta.instead = () => {
      void worker.close();
      return undefined;
    };
    await expect(readOlderDays({ adAccountId: '1', since: '2026-01-01' })).rejects.toThrow(
      'The worker is being stopped.'
    );
    // The account of the first 30 days was on its way.
    expect(meta.calls).toHaveLength(1);
    expect(saved('numbers')).toMatchObject({ lockedUntil: null, lastError: null });
    expect(numbers().from).toBe('2026-09-05');
    await syncInsights();
    await syncStructure();
    expect(meta.calls).toHaveLength(1);

    meta.instead = null;
    await startAdsWorker();
    await readOlderDays({ adAccountId: '1', since: '2026-08-10' });
    expect(numbers().from).toBe('2026-08-10');
  });

  it('knows the first day of 37 months also in a short month', () => {
    const account = { timezoneName: 'Asia/Kolkata' } as never;
    expect(oldestDay(account, new Date('2026-03-31T06:00:00Z'))).toBe('2023-03-01');
    expect(oldestDay(account, new Date('2026-12-29T06:00:00Z'))).toBe('2023-11-30');
  });
});

describe('the queue', () => {
  it('reads once at the start, and has one job per account for older days', async () => {
    await startAdsWorker();
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(2);
    expect(queue.add.mock.calls.map(([name, , options]) => [name, options.jobId])).toEqual([
      ['meta.ads.structure', 'boot-meta.ads.structure'],
      ['meta.ads.insights.daily', 'boot-meta.ads.insights.daily'],
    ]);
    await queueRangeRead('acc', '2026-01-01');
    expect(queue.add).toHaveBeenLastCalledWith(
      'meta.ads.insights.range',
      { adAccountId: 'acc', since: '2026-01-01' },
      { jobId: 'range-acc', removeOnFail: true }
    );
  });
});
