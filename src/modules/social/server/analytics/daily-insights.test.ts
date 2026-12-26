import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const upsert = vi.fn();
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { socialInsightDaily: { upsert: (...args: unknown[]) => upsert(...args) } },
}));

import { syncFacebookDailyInsights } from './daily-insights';

const config = { version: 'v26.0' };
const target = { integrationId: 'channel-1', objectId: 'object-1', token: 'token-1' };
/** 26 Dec, 03:00 in California: the last full Meta day is 25 Dec. */
const now = new Date('2026-12-26T11:00:00Z');

const graph = vi.fn<(params: URLSearchParams) => { status?: number; body: unknown }>();

function invalidMetric() {
  return {
    status: 400,
    body: {
      error: {
        message: '(#100) The value must be a valid insights metric',
        type: 'OAuthException',
        code: 100,
      },
    },
  };
}

function failure(code: number) {
  return { status: 400, body: { error: { message: `error ${code}`, code } } };
}

/** What was saved, as { 'YYYY-MM-DD metric': value }. */
function saved() {
  return Object.fromEntries(
    upsert.mock.calls.map(([{ create }]) => [
      `${create.date.toISOString().slice(0, 10)} ${create.metric}`,
      create.value,
    ])
  );
}

const requested = () => graph.mock.calls.map(([params]) => params.get('metric'));

beforeEach(() => {
  vi.clearAllMocks();
  graph.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', async (url: URL) => {
    const { status = 200, body } = graph(url.searchParams);
    return new Response(JSON.stringify(body), { status });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Page insights answer: one value per day, `end_time` is the Pacific midnight that closes it. */
function pageRow(name: string, values: { value: number; end_time: string }[]) {
  return {
    body: { data: [{ name, period: 'day', values, id: `object-1/insights/${name}/day` }] },
  };
}

describe('syncFacebookDailyInsights', () => {
  it('saves the current Page metrics under the day they cover', async () => {
    graph.mockImplementation((params) => {
      const base = { page_total_media_view_unique: 10, page_media_view: 20, page_views_total: 30 }[
        params.get('metric') ?? ''
      ] as number;
      return pageRow(params.get('metric') ?? '', [
        { value: base, end_time: '2026-12-25T08:00:00+0000' },
        { value: base + 1, end_time: '2026-12-26T08:00:00+0000' },
      ]);
    });

    await syncFacebookDailyInsights(config, target, now);

    expect(saved()).toEqual({
      '2026-12-24 reach': 10,
      '2026-12-25 reach': 11,
      '2026-12-24 impressions': 20,
      '2026-12-25 impressions': 21,
      '2026-12-24 profile_views': 30,
      '2026-12-25 profile_views': 31,
    });
    expect(requested()).toEqual([
      'page_total_media_view_unique',
      'page_media_view',
      'page_views_total',
    ]);
    const params = graph.mock.calls[0][0];
    expect(params.get('period')).toBe('day');
    expect(Number(params.get('since'))).toBe(Date.parse('2026-12-23T08:00:00Z') / 1000);
  });

  it('keeps the other metrics when Meta refuses one', async () => {
    graph.mockImplementation((params) => {
      const metric = params.get('metric') ?? '';
      if (metric === 'page_total_media_view_unique') return invalidMetric();
      return pageRow(metric, [{ value: 7, end_time: '2026-12-26T08:00:00+0000' }]);
    });

    await syncFacebookDailyInsights(config, target, now);

    expect(saved()).toEqual({ '2026-12-25 impressions': 7, '2026-12-25 profile_views': 7 });
  });

  it('does not save a day that is still running, and reads the summer offset right', async () => {
    graph.mockImplementation((params) =>
      pageRow(params.get('metric') ?? '', [
        { value: 5, end_time: '2026-07-10T07:00:00+0000' },
        { value: 1, end_time: '2026-07-11T07:00:00+0000' },
      ])
    );

    await syncFacebookDailyInsights(config, target, new Date('2026-07-10T11:00:00Z'));

    expect(saved()).toMatchObject({ '2026-07-09 reach': 5 });
    expect(upsert).toHaveBeenCalledTimes(3);
  });

  it.each([190, 4])('stops the channel on error %i', async (code) => {
    graph.mockReturnValue(failure(code));
    await expect(syncFacebookDailyInsights(config, target, now)).rejects.toMatchObject({ code });
    expect(graph).toHaveBeenCalledTimes(1);
  });
});
