import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { fetchAccountInsights, fetchAccountInsightsDetailed, fetchAudienceDemographics } =
  await import('./account-insights');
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
const refused = (code: number, message = 'no'): Reply => ({
  status: 400,
  body: { error: { message, code } },
});
const split = (keys: string[], lines: Record<string, [string[], number][]>): Reply => ({
  body: {
    data: Object.entries(lines).map(([name, results]) => ({
      name,
      total_value: {
        breakdowns: [
          {
            dimension_keys: keys,
            results: results.map(([dimension_values, value]) => ({ dimension_values, value })),
          },
        ],
      },
    })),
  },
});

beforeEach(() => {
  asked = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = new URL(input);
      asked.push(url);
      const metric = url.searchParams.get('metric') ?? '';
      const breakdown = url.searchParams.get('breakdown');
      const reply = replies[breakdown ? `${metric} by ${breakdown}` : metric] ?? refused(100);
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

describe('fetchAccountInsightsDetailed', () => {
  const REASON = '(#10) Application does not have permission for this action';

  it('asks one by one when Meta refuses a group, and keeps the good numbers', async () => {
    replies = {
      reach: daily('reach', 120),
      views: total('views', 300),
      likes: total('likes', 7),
      // Nobody replied: a real zero, not a missing number.
      replies: total('replies', 0),
      accounts_engaged: { body: { data: [] } },
    };
    const { values, errors } = await fetchAccountInsightsDetailed(config, 'instagram', '1', 't');
    expect(values).toEqual({ reach: 120, impressions: 300, likes: 7, replies: 0 });
    expect(errors).toContainEqual({ metric: 'reposts', code: 100, message: 'no' });
    expect(errors.map(({ metric }) => metric)).not.toContain('likes');
  });

  it('stops at a missing permission and says so', async () => {
    replies = { reach: refused(10, REASON) };
    expect(await fetchAccountInsightsDetailed(config, 'instagram', '1', 't')).toEqual({
      values: {},
      errors: [{ metric: 'reach', code: 10, message: REASON }],
    });
    expect(asked).toHaveLength(1);
  });

  it.each([
    ['a dead token', 190],
    ['a rate limit', 4],
  ])('throws %s, also from the later requests', async (_, code) => {
    replies = { reach: daily('reach', 1), views: refused(code) };
    await expect(
      fetchAccountInsightsDetailed(config, 'instagram', '1', 't')
    ).rejects.toBeInstanceOf(GraphApiError);
  });

  it('saves the parts of a split under their own names', async () => {
    replies = {
      'reach,views by follow_type': split(['follow_type'], {
        reach: [
          [['FOLLOWER'], 40],
          [['NON_FOLLOWER'], 60],
          [['UNKNOWN'], 5],
        ],
      }),
      'reach,views by media_product_type': split(['media_product_type'], {
        reach: [
          [['POST'], 10],
          [['CAROUSEL_CONTAINER'], 5],
          [['REELS'], 80],
        ],
        views: [[['AD'], 3]],
      }),
      'follows_and_unfollows by follow_type': split(['follow_type'], {
        follows_and_unfollows: [
          [['FOLLOWER'], 6],
          [['NON_FOLLOWER'], 2],
        ],
      }),
    };
    const { values } = await fetchAccountInsightsDetailed(config, 'instagram', '1', 't');
    expect(values).toEqual({
      'reach.followers': 40,
      'reach.non_followers': 60,
      'reach.feed': 15,
      'reach.reels': 80,
      'views.ad': 3,
      follows: 6,
      unfollows: 2,
    });
  });

  it('reads the Facebook split of one day', async () => {
    replies = {
      'page_media_view by is_from_ads': {
        body: {
          data: [
            {
              name: 'page_media_view',
              values: [
                { value: 30, end_time: 'd1', is_from_ads: '1' },
                { value: 50, end_time: 'd1', is_from_ads: '0' },
                { value: 99, end_time: 'd2', is_from_ads: '1' },
              ],
            },
          ],
        },
      },
    };
    const { values } = await fetchAccountInsightsDetailed(config, 'facebook', '1', 't');
    expect(values).toEqual({ 'views.from_ads': 30 });
  });

  it('never repeats a token that Meta put into its message', async () => {
    replies = { reach: refused(100, 'Bad access_token=EAAsecretsecret123 given') };
    const { errors } = await fetchAccountInsightsDetailed(config, 'instagram', '1', 't');
    expect(JSON.stringify(errors)).not.toContain('secretsecret');
  });
});

describe('fetchAudienceDemographics', () => {
  it('asks for this month and puts the biggest group first', async () => {
    replies = {
      'follower_demographics by age,gender': split(['gender', 'age'], {
        follower_demographics: [
          [['F', '18-24'], 10],
          [['M', '25-34'], 30],
        ],
      }),
    };
    const { snapshots } = await fetchAudienceDemographics(config, '1', 't');
    expect(snapshots).toEqual([
      {
        kind: 'follower',
        breakdown: 'age_gender',
        rows: [
          { key: '25-34|M', value: 30 },
          { key: '18-24|F', value: 10 },
        ],
      },
    ]);
    expect(Object.fromEntries(asked[0].searchParams)).toMatchObject({
      period: 'lifetime',
      timeframe: 'this_month',
      metric_type: 'total_value',
    });
  });

  it('leaves out an empty answer', async () => {
    const empty = { body: { data: [] } };
    replies = Object.fromEntries(
      ['follower_demographics', 'engaged_audience_demographics'].flatMap((metric) =>
        ['age', 'gender', 'age,gender', 'city', 'country'].map((part) => [
          `${metric} by ${part}`,
          empty,
        ])
      )
    );
    expect(await fetchAudienceDemographics(config, '1', 't')).toEqual({
      snapshots: [],
      errors: [],
    });
  });

  it('asks no more once a permission is missing', async () => {
    replies = { 'follower_demographics by age': refused(10) };
    const { errors } = await fetchAudienceDemographics(config, '1', 't');
    expect(errors).toHaveLength(1);
    expect(asked).toHaveLength(1);
  });
});
