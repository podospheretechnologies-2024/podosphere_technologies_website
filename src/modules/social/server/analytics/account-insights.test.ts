import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { fetchAccountInsights } = await import('./account-insights');
const { GraphApiError } = await import('../integrations/providers/meta/graph-client');

const config = { version: 'v26.0' };
type Reply = { status?: number; body: unknown };
let replies: Record<string, Reply>;
let asked: URL[];

const daily = (name: string, value: unknown): Reply => ({
  body: { data: [{ name, period: 'day', values: [{ value }, { value: 999 }] }] },
});
const total = (name: string, value: number): Reply => ({
  body: { data: [{ name, period: 'day', total_value: { value } }] },
});
const refused = (code: number): Reply => ({
  status: 400,
  body: { error: { message: 'no', code } },
});

beforeEach(() => {
  asked = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = new URL(input);
      asked.push(url);
      const reply = replies[url.searchParams.get('metric') ?? ''] ?? refused(100);
      return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
    })
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('fetchAccountInsights', () => {
  it('reads a Facebook Page with the metrics Meta still answers', async () => {
    replies = {
      page_total_media_view_unique: daily('page_total_media_view_unique', 75),
      page_media_view: daily('page_media_view', { a: 80, b: 3 }),
      page_views_total: daily('page_views_total', 0),
    };
    expect(await fetchAccountInsights(config, 'facebook', '1', 't')).toEqual({
      reach: 75,
      impressions: 83,
      profile_views: 0,
    });
    expect(asked.some((url) => url.href.includes('page_impressions'))).toBe(false);
  });

  it('asks Instagram for totals, except reach', async () => {
    replies = {
      reach: daily('reach', 120),
      views: total('views', 300),
      profile_views: total('profile_views', 9),
      website_clicks: total('website_clicks', 2),
    };
    expect(await fetchAccountInsights(config, 'instagram', '1', 't')).toEqual({
      reach: 120,
      impressions: 300,
      profile_views: 9,
      website_clicks: 2,
    });
    expect(asked.map((url) => url.searchParams.get('metric_type'))).toEqual([
      null,
      'total_value',
      'total_value',
      'total_value',
    ]);
  });

  it('keeps the other numbers when Meta refuses one', async () => {
    replies = {
      page_total_media_view_unique: daily('page_total_media_view_unique', 75),
      page_media_view: refused(100),
      page_views_total: refused(10),
    };
    expect(await fetchAccountInsights(config, 'facebook', '1', 't')).toEqual({ reach: 75 });
  });

  it('leaves out what Meta sends empty', async () => {
    replies = { reach: { body: { data: [] } } };
    expect(await fetchAccountInsights(config, 'instagram', '1', 't')).toEqual({});
  });

  it.each([
    ['a missing permission', 10],
    ['a dead token', 190],
    ['a rate limit', 4],
  ])('stops at once on %s', async (_, code) => {
    replies = { reach: refused(code) };
    await expect(fetchAccountInsights(config, 'instagram', '1', 't')).rejects.toBeInstanceOf(
      GraphApiError
    );
    expect(asked).toHaveLength(1);
  });
});
