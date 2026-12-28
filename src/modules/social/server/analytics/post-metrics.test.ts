import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'plain-token' }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0' }) }));

const { fetchPostMetrics } = await import('./post-metrics');
const { GraphApiError } = await import('../integrations/providers/meta/graph-client');

type Answer = { status?: number; body: unknown };
/** The metrics Meta knows for this post; one it doesn't know fails the whole call. */
let known: Record<string, unknown>;
let post: Record<string, unknown>;
let refuse: Answer | null;
let asked: { metrics: string[]; params: URLSearchParams }[];

const refused = (code: number, message = 'no'): Answer => ({
  status: 400,
  body: { error: { message, code } },
});

beforeEach(() => {
  asked = [];
  known = {};
  post = {};
  refuse = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const { pathname, searchParams } = new URL(input);
      let answer: Answer = { body: post };
      if (pathname.endsWith('/insights')) {
        const metrics = (searchParams.get('metric') ?? '').split(',');
        asked.push({ metrics, params: searchParams });
        answer =
          refuse ??
          (metrics.some((metric) => !(metric in known))
            ? refused(100, 'Invalid metric')
            : {
                body: {
                  data: metrics.map((name) => ({ name, values: [{ value: known[name] }] })),
                },
              });
      }
      return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
    })
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const REEL = {
  reach: 100,
  views: 200,
  saved: 3,
  shares: 4,
  likes: 9,
  comments: 1,
  total_interactions: 17,
  reposts: 2,
  ig_reels_avg_watch_time: 8400,
  ig_reels_video_view_total_time: 900000,
  reels_skip_rate: 41.5,
};

describe('fetchPostMetrics for Instagram', () => {
  it('reads a reel in one call, without the metrics a reel refuses', async () => {
    known = REEL;
    post = { like_count: 10, comments_count: 1, media_product_type: 'REELS' };
    const result = await fetchPostMetrics('instagram', 'm1', 'enc');
    expect(asked).toHaveLength(1);
    expect(asked[0].metrics).toEqual(Object.keys(REEL));
    expect(result).toEqual({
      metrics: {
        likes: 10,
        views: 200,
        comments: 1,
        shares: 4,
        reach: 100,
        impressions: 200,
        engagement: 17,
        saved: 3,
        clicks: null,
      },
      extra: { reposts: 2, watchTimeAvgMs: 8400, watchTimeTotalMs: 900000, skipRate: 41.5 },
      unavailable: false,
    });
  });

  it('keeps the good numbers of a post when Meta refuses one of the group', async () => {
    const { reach, views, likes } = REEL;
    known = { reach, views, likes, follows: 5, profile_visits: 0 };
    post = { media_product_type: 'FEED' };
    const { metrics, extra, error } = await fetchPostMetrics('instagram', 'm1', 'enc');
    expect(metrics).toMatchObject({ reach: 100, views: 200, likes: 9, saved: null });
    expect(extra).toEqual({ follows: 5, profileVisits: 0 });
    expect(error).toBe('Invalid metric');
  });

  it('says why when the permission is missing, and asks only once', async () => {
    refuse = refused(10, '(#10) Application does not have permission for this action');
    post = { like_count: 10, comments_count: 1, media_product_type: 'REELS' };
    const result = await fetchPostMetrics('instagram', 'm1', 'enc');
    expect(asked).toHaveLength(1);
    expect(result.metrics).toMatchObject({ likes: 10, reach: null });
    expect(result.error).toContain('does not have permission');
  });

  it('does not take a story with few viewers for a missing permission', async () => {
    refuse = refused(10, '(#10) Not enough viewers for the media to show insights');
    const result = await fetchPostMetrics('instagram', 's1', 'enc', 'STORY');
    expect(result).toMatchObject({
      unavailable: true,
      error: 'Not enough people have seen it yet',
    });
    expect(asked).toHaveLength(1);
  });

  it('reads the taps of a story', async () => {
    known = {
      ...Object.fromEntries(
        ['reach', 'views', 'shares', 'reposts', 'follows', 'profile_visits'].map((m) => [m, 1])
      ),
      replies: 4,
      link_clicks: 2,
      total_interactions: 6,
      navigation: { TAP_FORWARD: 30, TAP_EXIT: 5 },
    };
    const { metrics, extra } = await fetchPostMetrics('instagram', 's1', 'enc', 'STORY');
    expect(metrics.comments).toBe(4);
    expect(extra).toMatchObject({ linkClicks: 2, navigation: { tap_forward: 30, tap_exit: 5 } });
    expect(asked[1].params.get('breakdown')).toBe('story_navigation_action_type');
  });
});

describe('fetchPostMetrics for Facebook', () => {
  const PAGE_POST = {
    post_media_view: 80,
    post_total_media_view_unique: 60,
    post_clicks_by_type: { 'link clicks': 3, 'other clicks': 1 },
    post_reactions_by_type_total: { like: 4, love: 2 },
  };

  it('reads reactions by type and leaves video numbers to videos', async () => {
    known = PAGE_POST;
    post = {
      reactions: { summary: { total_count: 6 } },
      attachments: { data: [{ media_type: 'photo', type: 'photo' }] },
    };
    const { metrics, extra } = await fetchPostMetrics('facebook', 'p1', 'enc');
    expect(metrics).toMatchObject({ likes: 6, views: 80, reach: 60, clicks: 4 });
    expect(extra).toEqual({ reactions: { like: 4, love: 2 } });
    expect(asked).toHaveLength(1);
  });

  it('asks for the video numbers of a video', async () => {
    known = {
      ...PAGE_POST,
      post_video_views: 40,
      post_video_avg_time_watched: 5200,
      post_video_view_time: 208000,
    };
    post = { attachments: { data: [{ media_type: 'video', type: 'video_inline' }] } };
    const { extra } = await fetchPostMetrics('facebook', 'p1', 'enc');
    expect(extra).toMatchObject({
      videoViews: 40,
      videoAvgTimeMs: 5200,
      videoViewTimeMs: 208000,
    });
  });
});

describe('fetchPostMetrics when Meta is slow or stops us', () => {
  it('gives back what has arrived, with the reason timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL) =>
        new URL(input).pathname.endsWith('/insights')
          ? new Promise<Response>(() => {})
          : Promise.resolve(
              new Response(JSON.stringify({ like_count: 3, media_product_type: 'FEED' }))
            )
      )
    );
    const waiting = fetchPostMetrics('instagram', 'm1', 'enc');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await waiting).toMatchObject({ metrics: { likes: 3, reach: null }, error: 'timeout' });
  });

  describe('after the timeout', () => {
    let calls: string[];
    let answerLate: (answer: Answer) => void;

    /** The first call for insights hangs until `answerLate`; everything else is answered at once. */
    async function timeOut(token: string) {
      vi.useFakeTimers();
      calls = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((input: string | URL) => {
          const { pathname, searchParams } = new URL(input);
          calls.push(searchParams.get('metric') ?? 'fields');
          if (!pathname.endsWith('/insights')) {
            return Promise.resolve(new Response('{"like_count":3,"media_product_type":"FEED"}'));
          }
          return new Promise<Response>((resolve) => {
            answerLate = ({ status, body }) =>
              resolve(new Response(JSON.stringify(body), { status: status ?? 200 }));
          });
        })
      );
      const waiting = fetchPostMetrics('instagram', 'm1', token);
      await vi.advanceTimersByTimeAsync(15_000);
      expect((await waiting).error).toBe('timeout');
      expect(calls).toHaveLength(2);
    }

    it.each<[string, Answer]>([
      ['a refused group', refused(100, 'Invalid metric')],
      ['numbers', { body: { data: [{ name: 'reach', values: [{ value: 1 }] }] } }],
    ])('asks Meta nothing more when %s arrives', async (_, answer) => {
      await timeOut('enc-1');
      answerLate(answer);
      await vi.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(2);
    });

    it('tells the next post of the channel about a late rate limit, once', async () => {
      await timeOut('enc-2');
      answerLate(refused(80002, 'too many calls'));
      await vi.advanceTimersByTimeAsync(0);
      await expect(fetchPostMetrics('instagram', 'm2', 'enc-2')).rejects.toMatchObject({
        code: 80002,
      });
      expect(calls).toHaveLength(2);
      const next = fetchPostMetrics('instagram', 'm2', 'enc-2');
      await vi.advanceTimersByTimeAsync(15_000);
      expect((await next).metrics.likes).toBe(3);
    });
  });

  it('does not ask one by one when Meta has a problem of its own', async () => {
    refuse = refused(2, 'Service temporarily unavailable');
    post = { media_product_type: 'FEED' };
    await fetchPostMetrics('instagram', 'm1', 'enc');
    expect(asked).toHaveLength(1);
  });

  it.each([190, 4, 613, 80002])('throws code %i for the sync to handle', async (code) => {
    refuse = refused(code);
    post = { media_product_type: 'FEED' };
    await expect(fetchPostMetrics('instagram', 'm1', 'enc')).rejects.toBeInstanceOf(GraphApiError);
  });
});
