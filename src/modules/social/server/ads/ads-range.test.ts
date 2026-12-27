import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_GRAPH_VERSION: 'v1', META_APP_SECRET: '' }),
}));
vi.mock('@/shared/lib/crypto', () => ({
  decrypt: (value: string) => value,
  encrypt: (value: string) => value,
}));
vi.mock('@/shared/lib/redis', () => ({
  redis: { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue('OK') },
}));
vi.mock('../integrations/providers/meta/graph-client', async (original) => ({
  ...(await original<object>()),
  graphGet: vi.fn().mockResolvedValue({ data: [] }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: vi.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    adAccount: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'acc',
        externalId: 'act_1',
        name: 'Ads',
        currency: 'INR',
        status: 1,
        accessTokenEncrypted: 'token',
        refreshNeeded: false,
      }),
    },
  },
}));

import { redis } from '@/shared/lib/redis';
import { lastDays } from '@/shared/lib/metric-window';
import { graphGet } from '../integrations/providers/meta/graph-client';
import { adsRange } from './ads-range';
import { adsService } from './ads.service';

const SCOPE = { organizationId: 'org', customerIds: ['client'] };
const THIRTY = { since: '2026-12-03', until: '2027-01-01' };

/** The days of every insights request to Meta. */
const askedDays = () =>
  vi
    .mocked(graphGet)
    .mock.calls.filter(([, path]) => String(path).endsWith('/insights'))
    .map(([, , , params]) => {
      expect(params).not.toHaveProperty('date_preset');
      return JSON.parse(String((params as { time_range: string }).time_range));
    });

describe('the days of the Ads page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    // 1 January, 01:00 in India; still 31 December in UTC.
    vi.setSystemTime(new Date('2026-12-31T19:30:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('"30 days" is the shared window that Home uses, today included', async () => {
    const home = lastDays(30, 'Asia/Kolkata');
    expect(await adsRange('org', { mode: 'preset', datePreset: 'last_30d' })).toEqual(THIRTY);
    expect(THIRTY).toEqual({ since: home.fromDay, until: home.toDay });
    expect(await adsRange('org', { mode: 'preset', datePreset: 'last_7d' })).toEqual({
      since: '2026-12-26',
      until: '2027-01-01',
    });
    const custom = { since: '2026-11-01', until: '2026-11-05' };
    expect(await adsRange('org', { mode: 'range', ...custom })).toEqual(custom);
  });

  it('asks Meta for those days, returns them, and keeps the cache per day', async () => {
    const page = await adsService.overview(SCOPE, 'act_1', {
      mode: 'preset',
      datePreset: 'last_30d',
    });
    expect(page).toMatchObject(THIRTY);
    expect(askedDays()).toEqual(Array(5).fill(THIRTY));
    expect(vi.mocked(redis.set).mock.calls[0][0]).toContain('2027-01-01');
  });

  it('keeps the stored copy, and reads Meta again on Refresh once it is a minute old', async () => {
    const day = { mode: 'preset', datePreset: 'last_30d' } as const;
    const stored = (seconds: number) =>
      vi.mocked(redis.get).mockImplementation(async (key) =>
        String(key).includes(':ver:')
          ? null
          : JSON.stringify({ fetchedAt: new Date(Date.now() - seconds * 1000).toISOString() })
      );
    stored(300);
    await adsService.overview(SCOPE, 'act_1', day);
    expect(graphGet).not.toHaveBeenCalled();
    stored(30);
    await adsService.overview(SCOPE, 'act_1', day, { fresh: true });
    expect(graphGet).not.toHaveBeenCalled();
    stored(300);
    const page = await adsService.overview(SCOPE, 'act_1', day, { fresh: true });
    expect(page.fetchedAt).toBe(new Date().toISOString());
    vi.mocked(redis.get).mockResolvedValue(null);
  });

  it('lists only the leads of those days', async () => {
    vi.mocked(graphGet).mockImplementation(async (_config, path, _token, params) => {
      if (String(path).endsWith('/ads')) {
        return { data: [{ id: 'ad1', name: 'Ad', effective_status: 'ACTIVE' }] };
      }
      if (String(path).endsWith('/insights') && params?.level === 'ad') {
        return { data: [{ ad_id: 'ad1', actions: [{ action_type: 'lead', value: '3' }] }] };
      }
      if (path === 'ad1/leads') {
        return {
          data: [
            { id: 'today', created_time: '2027-01-01T00:10:00+0530' },
            { id: 'first', created_time: '2026-12-03T00:00:00+0530' },
            { id: 'before', created_time: '2026-12-02T23:59:00+0530' },
          ],
        };
      }
      return { data: [] };
    });
    const page = await adsService.overview(SCOPE, 'act_1', {
      mode: 'preset',
      datePreset: 'last_30d',
    });
    expect(page.leads.map((lead) => lead.id)).toEqual(['today', 'first']);
    vi.mocked(graphGet).mockReset().mockResolvedValue({ data: [] });
  });

  it('compares the report with the 30 days before them', async () => {
    const report = await adsService.report(
      SCOPE,
      'act_1',
      { mode: 'preset', datePreset: 'last_30d' },
      'campaign',
      'none',
      true
    );
    const before = { since: '2026-11-03', until: '2026-12-02' };
    expect(report).toMatchObject({
      ...THIRTY,
      compareSince: before.since,
      compareUntil: before.until,
    });
    expect(askedDays()).toEqual([THIRTY, before]);
  });
});
