import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => {
  const model = () => ({
    findMany: vi.fn(),
    findUnique: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  });
  return {
    socialIntegration: model(),
    socialPost: model(),
    socialExternalPost: model(),
    socialInsightDaily: model(),
    socialSyncState: model(),
    $transaction: vi.fn(),
  };
});
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));
vi.mock('../integrations/integration.repository', () => ({
  integrationRepository: { markRefreshNeeded: vi.fn() },
  cleanChannelName: (name: string) => name.trim(),
}));
vi.mock('../integrations/integration.service', () => ({
  integrationService: { getAccessToken: vi.fn() },
}));

import { RefreshTokenError } from '../integrations/core/provider.errors';
import { integrationRepository } from '../integrations/integration.repository';
import { integrationService } from '../integrations/integration.service';
import { syncYouTube, viewsOfDay } from './youtube-sync';

const now = new Date('2026-12-27T04:00:00Z');
const channel = (id: string) => ({
  id,
  organizationId: 'org-a',
  internalId: `UC-${id}`,
  name: 'Client TV',
  username: '@tv',
  picture: 'pic',
});
const post = (releaseId: string) => ({
  content: `Caption ${releaseId}`,
  publishDate: now,
  releaseId,
  releaseUrl: `https://www.youtube.com/watch?v=${releaseId}`,
});

const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refuse = (reason: string, status: number) =>
  answer({ error: { message: 'x', errors: [{ reason }] } }, status);
const asked = (call = 0) => new URL(String(fetchMock.mock.calls[call][0]));
const daily = () =>
  db.socialInsightDaily.upsert.mock.calls.map(([{ create }]) => [create.metric, create.value]);
const states = () =>
  db.socialSyncState.upsert.mock.calls.map(([{ create }]) => [
    create.integrationId,
    create.kind,
    create.lastError,
  ]);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now, toFake: ['Date'] });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('GOOGLE_CLIENT_ID', 'id');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  vi.mocked(integrationService.getAccessToken).mockResolvedValue('at');
  db.socialIntegration.findMany.mockImplementation(async ({ where }) =>
    where.refreshNeeded || where.disabled ? [] : [channel('a')]
  );
  db.socialPost.findMany.mockResolvedValue([]);
  db.socialSyncState.findUnique.mockResolvedValue(null);
  db.socialSyncState.findMany.mockResolvedValue([]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('numbers of the videos', () => {
  it('asks for 50 at a time and saves only what YouTube gives', async () => {
    const posts = Array.from({ length: 51 }, (_, index) => post(`v${index}`));
    db.socialPost.findMany.mockResolvedValue(posts);
    fetchMock.mockImplementation(async (url) =>
      answer({
        items: new URL(url).searchParams
          .get('id')!
          .split(',')
          .map((id) => ({ id, statistics: { viewCount: '7', likeCount: '2', commentCount: '1' } })),
      })
    );
    expect(await syncYouTube('post-metrics', {})).toEqual({ supported: true, channels: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(asked(0).searchParams.get('id')!.split(',')).toHaveLength(50);
    expect(asked(1).searchParams.get('id')).toBe('v50');
    expect(db.socialExternalPost.upsert).toHaveBeenCalledTimes(51);
    const { create, update } = db.socialExternalPost.upsert.mock.calls[0][0];
    expect(update).toEqual({
      videoViews: 7,
      likes: 2,
      comments: 1,
      engagement: 3,
      metricsAt: now,
    });
    expect(create).toMatchObject({
      integrationId: 'a',
      externalId: 'v0',
      type: 'video',
      caption: 'Caption v0',
      permalink: 'https://www.youtube.com/watch?v=v0',
      publishedAt: now,
    });
    expect(create).not.toHaveProperty('reach');
    expect(create).not.toHaveProperty('impressions');
  });

  it('leaves hidden numbers empty and forgets a video that was deleted', async () => {
    db.socialPost.findMany.mockResolvedValue([post('v1'), post('gone')]);
    fetchMock.mockResolvedValue(answer({ items: [{ id: 'v1', statistics: { viewCount: '0' } }] }));
    await syncYouTube('posts', {});
    expect(db.socialPost.findMany.mock.calls[0][0]).toMatchObject({
      where: { integrationId: 'a', state: 'PUBLISHED' },
      take: 50,
    });
    expect(db.socialExternalPost.upsert).toHaveBeenCalledTimes(1);
    expect(db.socialExternalPost.upsert.mock.calls[0][0].update).toMatchObject({
      videoViews: 0,
      likes: null,
      comments: null,
      engagement: null,
    });
    expect(db.socialExternalPost.deleteMany).toHaveBeenCalledWith({
      where: { integrationId: 'a', externalId: { in: ['gone'] } },
    });
  });

  it('asks nothing for a channel without videos from here', async () => {
    await syncYouTube('posts', {});
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('numbers of the channel', () => {
  const snippet = { title: 'Client TV', customUrl: '@tv', thumbnails: { default: { url: 'pic' } } };
  const counts = { subscriberCount: '120', viewCount: '1000', videoCount: '9' };
  const found = (statistics: object, other: object = {}) =>
    answer({ items: [{ id: 'UC-a', snippet: { ...snippet, ...other }, statistics }] });
  const cursor = () => JSON.parse(db.socialSyncState.upsert.mock.calls[0][0].create.cursor);

  it('saves subscribers at once, and views from the second day on', async () => {
    fetchMock.mockImplementation(async () => found(counts));
    await syncYouTube('daily-numbers', {});
    expect(asked().searchParams.get('id')).toBe('UC-a');
    expect(daily()).toEqual([['followers', 120]]);
    expect(cursor()).toEqual({ day: '2026-12-27', before: null, views: 1000, videos: 9 });
    expect(db.socialIntegration.update).not.toHaveBeenCalled();

    db.socialInsightDaily.upsert.mockClear();
    db.socialSyncState.findUnique.mockResolvedValue({
      cursor: JSON.stringify({ day: '2026-12-26', before: null, views: 940, videos: 9 }),
    });
    await syncYouTube('daily-numbers', {});
    expect(daily()).toEqual([
      ['followers', 120],
      ['impressions', 60],
    ]);
  });

  it('does not save subscribers that the channel hides', async () => {
    fetchMock.mockResolvedValue(
      found({ ...counts, subscriberCount: '0', hiddenSubscriberCount: true })
    );
    await syncYouTube('daily-numbers', {});
    expect(daily()).toEqual([]);
  });

  it('takes over a new name', async () => {
    fetchMock.mockResolvedValue(found(counts, { title: 'New name' }));
    await syncYouTube('daily-numbers', {});
    expect(db.socialIntegration.update).toHaveBeenCalledWith({
      where: { id: 'a' },
      data: { name: 'New name', username: '@tv', picture: 'pic' },
    });
  });

  it('counts the views of one day', () => {
    const last = { day: '2026-12-26', before: 900, views: 1000, videos: 1 };
    expect(viewsOfDay(null, '2026-12-26', 5)).toEqual({ before: null, gained: null });
    // Synced again on the same day: still everything since the day before.
    expect(viewsOfDay(last, '2026-12-26', 1010)).toEqual({ before: 900, gained: 110 });
    expect(viewsOfDay(last, '2026-12-27', 1010)).toEqual({ before: 1000, gained: 10 });
    expect(viewsOfDay(last, '2026-12-27', 990)).toEqual({ before: 1000, gained: 0 });
    // Weeks without a sync do not end up on one day.
    expect(viewsOfDay(last, '2027-01-20', 9000)).toEqual({ before: null, gained: null });
  });
});

describe('errors', () => {
  beforeEach(() => {
    db.socialIntegration.findMany.mockImplementation(async ({ where }) =>
      where.refreshNeeded || where.disabled ? [] : [channel('a'), channel('b')]
    );
    db.socialPost.findMany.mockResolvedValue([post('v1')]);
  });
  const good = () => answer({ items: [{ id: 'v1', statistics: { viewCount: '1' } }] });

  it('marks a channel whose login was taken back and goes on with the next', async () => {
    fetchMock.mockResolvedValueOnce(refuse('authError', 401)).mockResolvedValueOnce(good());
    expect(await syncYouTube('posts', {})).toEqual({ supported: true, channels: 1 });
    expect(vi.mocked(integrationRepository.markRefreshNeeded).mock.calls).toEqual([['a']]);
    expect(states()).toEqual([
      ['a', 'youtube-posts', expect.stringMatching(/Connect it again/)],
      ['b', 'youtube-posts', null],
    ]);
  });

  it('does not take an answer without a list for deleted videos', async () => {
    fetchMock.mockImplementation(async () => answer({ kind: 'youtube#videoListResponse' }));
    expect(await syncYouTube('posts', {})).toEqual({ supported: true, channels: 0 });
    expect(db.socialExternalPost.deleteMany).not.toHaveBeenCalled();
    expect(states()).toContainEqual([
      'a',
      'youtube-posts',
      expect.stringMatching(/list of videos/),
    ]);
  });

  it('goes on when a token cannot be renewed', async () => {
    vi.mocked(integrationService.getAccessToken).mockRejectedValueOnce(
      new RefreshTokenError('google', 'Token has been expired or revoked.')
    );
    fetchMock.mockResolvedValueOnce(good());
    expect(await syncYouTube('posts', {})).toEqual({ supported: true, channels: 1 });
  });

  it('stops when the limit of the app is used up, and keeps what was saved', async () => {
    fetchMock.mockResolvedValue(refuse('quotaExceeded', 403));
    expect(await syncYouTube('posts', {})).toEqual({ supported: true, channels: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(integrationRepository.markRefreshNeeded).not.toHaveBeenCalled();
    expect(db.socialExternalPost.deleteMany).not.toHaveBeenCalled();
  });
});

describe('a login that stays taken back', () => {
  const lastSynced = (days: number) =>
    db.socialSyncState.findMany.mockResolvedValue([
      { integrationId: 'old', lastSuccessAt: new Date(now.getTime() - days * 86_400_000) },
      { integrationId: 'old', lastSuccessAt: null },
    ]);
  beforeEach(() => {
    db.socialIntegration.findMany.mockImplementation(async ({ where }) =>
      where.refreshNeeded ? [{ id: 'old' }] : []
    );
  });

  it('loses its YouTube numbers within 7 days, in the asked workspace only', async () => {
    lastSynced(5.9);
    await syncYouTube('daily-numbers', { organizationId: 'org-a' });
    expect(db.$transaction).not.toHaveBeenCalled();
    lastSynced(6);
    await syncYouTube('daily-numbers', { organizationId: 'org-a' });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.socialExternalPost.deleteMany).toHaveBeenCalledWith({
      where: { integrationId: 'old' },
    });
    expect(db.socialInsightDaily.deleteMany).toHaveBeenCalledWith({
      where: { integrationId: 'old' },
    });
    expect(db.socialIntegration.findMany.mock.calls[1][0].where).toEqual({
      organizationId: 'org-a',
      providerIdentifier: 'youtube',
      refreshNeeded: true,
      deletedAt: null,
    });
    expect(db.socialPost.deleteMany).not.toHaveBeenCalled();
  });
});

describe('a paused channel', () => {
  const DAY_MS = 86_400_000;
  /** One channel whose last sync was long ago, in a small copy of the tables. */
  function paused() {
    const row = { ...channel('p'), disabled: true, refreshNeeded: false };
    const saved = new Map([['youtube-daily', new Date(now.getTime() - 60 * DAY_MS)]]);
    db.socialIntegration.findMany.mockImplementation(async ({ where }) =>
      (where.disabled ?? row.disabled) === row.disabled && where.refreshNeeded === row.refreshNeeded
        ? [row]
        : []
    );
    db.socialSyncState.upsert.mockImplementation(async ({ create }) => {
      if (create.lastSuccessAt) saved.set(create.kind, create.lastSuccessAt);
    });
    db.socialSyncState.findMany.mockImplementation(async ({ where }) =>
      [...saved]
        .filter(([kind]) => where.kind.in.includes(kind))
        .map(([, lastSuccessAt]) => ({ integrationId: 'p', lastSuccessAt }))
    );
    /** What the real `getAccessToken` does when Google refuses. */
    const takeBack = () =>
      vi.mocked(integrationService.getAccessToken).mockImplementation(async () => {
        row.refreshNeeded = true;
        throw new RefreshTokenError('google', 'Token has been expired or revoked.');
      });
    return { row, takeBack };
  }
  const runOnDay = async (day: number) => {
    vi.setSystemTime(now.getTime() + day * DAY_MS);
    await syncYouTube('daily-numbers', {});
  };

  it('keeps its numbers as long as the login works, and gets no new ones', async () => {
    paused();
    for (const day of [0, 1, 2]) await runOnDay(day);
    expect(integrationService.getAccessToken).toHaveBeenCalledTimes(3);
    expect(db.socialIntegration.findMany.mock.calls[0][0].where).toMatchObject({
      disabled: true,
      tokenExpiration: { lt: now },
    });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(daily()).toEqual([]);
  });

  it('loses them within 7 days after the login was last seen to work', async () => {
    const { row, takeBack } = paused();
    await runOnDay(0);
    takeBack();
    await runOnDay(1);
    expect(row.refreshNeeded).toBe(true);
    await runOnDay(5);
    expect(db.$transaction).not.toHaveBeenCalled();
    await runOnDay(6);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it('loses them at once when nobody knows how long the login has been refused', async () => {
    const { takeBack } = paused();
    takeBack();
    await runOnDay(0);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it('is not asked about when our own keys are missing', async () => {
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '');
    paused();
    await runOnDay(0);
    expect(integrationService.getAccessToken).not.toHaveBeenCalled();
  });

  it('is left alone when Google cannot be reached', async () => {
    paused();
    vi.mocked(integrationService.getAccessToken).mockRejectedValue(new Error('no answer'));
    await runOnDay(0);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.socialSyncState.upsert).not.toHaveBeenCalled();
  });
});
