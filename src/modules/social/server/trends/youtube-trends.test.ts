import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  rights: ['view', 'draft'] as string[],
  key: undefined as string | undefined,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ YOUTUBE_API_KEY: session.key }) }));
vi.mock('../integrations/integration.service', () => ({
  integrationService: { getAccessToken: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    createMany: vi.fn(),
    upsert: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  });
  return {
    prisma: {
      organization: model(),
      socialClientMember: { findMany: vi.fn() },
      socialCustomer: model(),
      socialIntegration: model(),
      socialYouTubeList: model(),
      socialYouTubeTopic: model(),
      socialYouTubeUsage: model(),
    },
  };
});

import { GET, PUT } from '@/app/api/social/trends/youtube/route';
import { getCurrentUser } from '@/modules/auth/server/session';
import { prisma } from '@/shared/lib/prisma';
import { integrationService } from '../integrations/integration.service';
import {
  durationSeconds,
  quotaDay,
  SEARCHES_PER_DAY,
  topicKey,
  youtubeTrendsService,
} from './youtube-trends.service';

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;
const mocked = (fn: unknown) => fn as Mock;
const fetchMock = vi.fn();

const NOW = new Date('2026-12-28T01:30:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 60 * 60 * 1000);
const request = (method = 'GET', body?: object, client = 'client-a') =>
  new NextRequest(`https://social.example.com/api/social/trends/youtube?client=${client}`, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

const video = (id: string) => ({
  id,
  snippet: {
    title: `Title ${id}`,
    channelTitle: 'Some channel',
    publishedAt: '2026-12-25T10:00:00Z',
    thumbnails: { medium: { url: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` } },
  },
  contentDetails: { duration: 'PT1M5S' },
  statistics: { viewCount: '12000' },
});
const VIDEO_ITEM = {
  id: 'v1',
  title: 'Title v1',
  channel: 'Some channel',
  link: 'https://www.youtube.com/watch?v=v1',
  thumbnailUrl: 'https://i.ytimg.com/vi/v1/mqdefault.jpg',
  publishedAt: '2026-12-25T10:00:00Z',
  views: 12000,
  seconds: 65,
};
const row = (listKey: string, fields: object = {}) => ({
  id: listKey,
  listKey,
  videos: [VIDEO_ITEM],
  readAt: hoursAgo(24),
  triedAt: hoursAgo(24),
  note: null,
  ...fields,
});
const followed = (...topics: [string, string][]) =>
  db.socialYouTubeTopic.findMany.mockResolvedValue(
    topics.map(([organizationId, topic]) => ({ organizationId, topic }))
  );
const urls = () => fetchMock.mock.calls.map(([url]) => new URL(url));
const searches = () => urls().filter((url) => url.pathname.endsWith('/search'));
const charts = () => urls().filter((url) => url.searchParams.has('chart'));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', fetchMock);
  session.rights = ['view', 'draft'];
  session.key = 'test-key';
  mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role: 'MEMBER',
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  });
  for (const model of Object.values(db)) {
    model.findMany?.mockResolvedValue([]);
    model.findFirst?.mockResolvedValue(null);
    model.updateMany?.mockResolvedValue({ count: 1 });
  }
  db.socialClientMember.findMany.mockImplementation(async () => [
    { customerId: 'client-a', permissions: session.rights },
  ]);
  db.organization.findUnique.mockResolvedValue({ timeZone: 'Asia/Kolkata' });
  db.organization.findMany.mockResolvedValue([{ id: 'org-a' }, { id: 'org-b' }]);
  db.socialCustomer.findFirst.mockResolvedValue({ name: 'Client A' });
  fetchMock.mockImplementation(async (address: string) => {
    const url = new URL(address);
    return Response.json({
      items: url.pathname.endsWith('/search') ? [{ id: { videoId: 'v1' } }] : [video('v1')],
    });
  });
});
afterEach(() => vi.useRealTimers());

describe('opening the page', () => {
  it('never asks YouTube', async () => {
    db.socialYouTubeTopic.findFirst.mockResolvedValue({ topic: 'Silk Sarees' });
    db.socialYouTubeList.findMany.mockResolvedValue([
      row('chart:IN'),
      row(topicKey('silk sarees')),
    ]);
    expect(await (await GET(request())).json()).toMatchObject({
      isReady: true,
      topic: 'Silk Sarees',
      popular: { videos: [VIDEO_ITEM] },
      shortVideos: { videos: [VIDEO_ITEM] },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says that nothing is set up without a key and a channel', async () => {
    session.key = undefined;
    expect(await (await GET(request())).json()).toMatchObject({ isReady: false, popular: null });
    db.socialIntegration.findFirst.mockResolvedValue({ id: 'yt' });
    expect(await (await GET(request())).json()).toMatchObject({ isReady: true });
    expect(db.socialIntegration.findFirst.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org-a',
      providerIdentifier: 'youtube',
      refreshNeeded: false,
    });
  });

  it('never shows numbers that are over a week old', async () => {
    db.socialYouTubeList.findMany.mockResolvedValue([row('chart:IN', { readAt: hoursAgo(170) })]);
    expect(await (await GET(request())).json()).toMatchObject({
      popular: { videos: [], readAt: null },
    });
  });

  it('is for people with this client only', async () => {
    expect((await GET(request('GET', undefined, 'client-b'))).status).toBe(404);
    session.rights = ['view'];
    expect((await GET(request())).status).toBe(200);
    expect((await PUT(request('PUT', { topic: 'kites' }))).status).toBe(404);
    expect(db.socialYouTubeTopic.upsert).not.toHaveBeenCalled();
  });
});

describe('a topic', () => {
  it('is read right away, with the words YouTube asks for', async () => {
    db.socialYouTubeList.findMany.mockResolvedValue([row('chart:IN')]);
    const answer = await PUT(request('PUT', { topic: '  silk   sarees ' }));
    expect(await answer.json()).toEqual({ note: null });
    expect(db.socialYouTubeTopic.upsert.mock.calls[0][0]).toMatchObject({
      where: { customerId: 'client-a' },
      create: { organizationId: 'org-a', topic: 'silk sarees' },
    });
    expect(Object.fromEntries(searches()[0].searchParams)).toMatchObject({
      q: 'silk sarees',
      order: 'viewCount',
      videoDuration: 'short',
      regionCode: 'IN',
      safeSearch: 'strict',
      publishedAfter: '2026-12-14T01:30:00Z',
      key: 'test-key',
    });
    expect(db.socialYouTubeList.upsert.mock.calls[0][0]).toMatchObject({
      where: { listKey: topicKey('SILK sarees') },
      create: { videos: [VIDEO_ITEM], readAt: NOW, note: null },
    });
  });

  it('that another client reads already costs nothing', async () => {
    db.socialYouTubeList.findMany.mockResolvedValue([
      row('chart:IN'),
      row(topicKey('kites'), { readAt: hoursAgo(3) }),
    ]);
    await PUT(request('PUT', { topic: 'Kites' }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.socialYouTubeUsage.updateMany).not.toHaveBeenCalled();
  });

  it('waits for tomorrow when the searches of the day are gone', async () => {
    db.socialYouTubeList.findMany.mockResolvedValue([row('chart:IN')]);
    db.socialYouTubeUsage.updateMany.mockResolvedValue({ count: 0 });
    const answer = await PUT(request('PUT', { topic: 'kites' }));
    expect(await answer.json()).toEqual({ note: expect.stringContaining('tomorrow') });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(SEARCHES_PER_DAY.job + SEARCHES_PER_DAY.people).toBeLessThan(100);
  });

  it('counts for its workspace and for all people, apart from the daily job', async () => {
    db.socialYouTubeList.findMany.mockResolvedValue([row('chart:IN')]);
    await PUT(request('PUT', { topic: 'kites' }));
    expect(db.socialYouTubeUsage.updateMany.mock.calls.map(([query]) => query.where)).toEqual([
      { day: '2026-12-27', who: 'org-a', searches: { lt: SEARCHES_PER_DAY.workspace } },
      { day: '2026-12-27', who: 'people', searches: { lt: SEARCHES_PER_DAY.people } },
    ]);
  });

  it('never has the same key as another one for the database, which ignores accents', () => {
    expect(topicKey('café')).not.toBe(topicKey('cafe'));
    expect(topicKey('Kites')).toBe(topicKey('kites'));
    expect(topicKey('café')).toMatch(/^topic:[0-9a-f]{64}$/);
  });

  it("does not show Google's words about the server and its project", async () => {
    db.socialYouTubeList.findMany.mockResolvedValue([row('chart:IN')]);
    const message =
      'The originating IP address of the call (203.0.113.9) violates this restriction';
    fetchMock.mockImplementation(async () =>
      Response.json({ error: { message, errors: [{ reason: 'ipBlocked' }] } }, { status: 403 })
    );
    const text = JSON.stringify(await (await PUT(request('PUT', { topic: 'kites' }))).json());
    expect(text).toContain('key of this server');
    expect(text).not.toContain('203.0.113.9');
    const { create } = db.socialYouTubeList.upsert.mock.calls[0][0];
    expect(create.note).not.toContain('203.0.113.9');
  });

  it.each(['x', '123', 'a'.repeat(61)])('"%s" is refused', async (topic) => {
    expect((await PUT(request('PUT', { topic }))).status).toBe(400);
  });

  it('can be taken away', async () => {
    await PUT(request('PUT', { topic: '' }));
    expect(db.socialYouTubeTopic.deleteMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-a',
      customerId: 'client-a',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the daily read', () => {
  it('reads the chart once and a topic once for all clients, and deletes what is old', async () => {
    followed(['org-a', 'Kites'], ['org-b', 'kites'], ['org-a', 'sarees']);
    expect(await youtubeTrendsService.refresh(NOW)).toBeNull();
    expect(charts()).toHaveLength(1);
    expect(charts()[0].searchParams.get('regionCode')).toBe('IN');
    expect(searches().map((url) => url.searchParams.get('q'))).toEqual(['Kites', 'sarees']);
    const [{ OR }] = db.socialYouTubeList.deleteMany.mock.calls.map(([query]) => query.where);
    expect(OR[0]).toEqual({ readAt: { lt: hoursAgo(7 * 24) } });
  });

  it('does not read again what is new, and starts with what waited longest', async () => {
    followed(['org-a', 'new'], ['org-a', 'older'], ['org-a', 'never']);
    db.socialYouTubeList.findMany.mockResolvedValue([
      row('chart:IN', { readAt: hoursAgo(2) }),
      row(topicKey('new'), { readAt: hoursAgo(2) }),
      row(topicKey('older')),
    ]);
    await youtubeTrendsService.refresh(NOW);
    expect(charts()).toHaveLength(0);
    expect(searches().map((url) => url.searchParams.get('q'))).toEqual(['never', 'older']);
  });

  it("uses a workspace's own channel only for that workspace when there is no key", async () => {
    session.key = undefined;
    followed(['org-a', 'kites'], ['org-b', 'sarees']);
    db.socialIntegration.findFirst.mockImplementation(
      async ({ where }: { where: { organizationId: string } }) =>
        where.organizationId === 'org-b' ? { id: 'yt-b' } : null
    );
    mocked(integrationService.getAccessToken).mockResolvedValue('token-b');
    await youtubeTrendsService.refresh(NOW);
    expect(searches().map((url) => url.searchParams.get('q'))).toEqual(['sarees']);
    expect(searches()[0].searchParams.has('key')).toBe(false);
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Authorization: 'Bearer token-b' });
  });

  it('stops for the day when the limit of YouTube is reached', async () => {
    followed(['org-a', 'kites'], ['org-a', 'sarees']);
    fetchMock.mockImplementation(async () =>
      Response.json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 })
    );
    // No second try: that would only fail again.
    expect(await youtubeTrendsService.refresh(NOW)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { update } = db.socialYouTubeList.upsert.mock.calls[0][0];
    expect(update.note).toContain('limit');
    // The videos of yesterday stay.
    expect(update).not.toHaveProperty('videos');
  });

  it.each([401, 403])(
    'goes on with the next workspace when a channel is refused (%s)',
    async (status) => {
      session.key = undefined;
      followed(['org-a', 'kites'], ['org-b', 'kites'], ['org-a', 'sarees'], ['org-b', 'lamps']);
      db.socialIntegration.findFirst.mockImplementation(
        async ({ where }: { where: { organizationId: string } }) => ({ id: where.organizationId })
      );
      mocked(integrationService.getAccessToken).mockImplementation(
        async ({ id }: { id: string }) => `token-${id}`
      );
      const good = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url: string, init: RequestInit) =>
        JSON.stringify(init.headers).includes('token-org-a')
          ? Response.json({ error: { errors: [{ reason: 'authError' }] } }, { status })
          : good(url)
      );
      expect(await youtubeTrendsService.refresh(NOW)).toBeNull();
      // The refused login is tried once, and never costs a search again.
      const tried = fetchMock.mock.calls.filter(([, init]) =>
        init.headers.Authorization.endsWith('org-a')
      );
      expect(tried).toHaveLength(1);
      expect(charts()).toHaveLength(2);
      expect(searches().map((url) => url.searchParams.get('q'))).toEqual(['kites', 'lamps']);
    }
  );

  it('stops after three failures in a row', async () => {
    followed(...['a1', 'b1', 'c1', 'd1', 'e1'].map((topic): [string, string] => ['org-a', topic]));
    db.socialYouTubeList.findMany.mockResolvedValue([row('chart:IN', { readAt: hoursAgo(1) })]);
    fetchMock.mockRejectedValue(new Error('timeout'));
    expect(await youtubeTrendsService.refresh(NOW)).toBe('YouTube could not be reached');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('asks for another try when YouTube did not answer', async () => {
    fetchMock.mockRejectedValue(new Error('socket closed test-key'));
    const failure = await youtubeTrendsService.refresh(NOW);
    expect(failure).toBe('YouTube could not be reached');
  });

  it('does nothing without a key and a channel', async () => {
    session.key = undefined;
    followed(['org-a', 'kites']);
    expect(await youtubeTrendsService.refresh(NOW)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it('reads a length and the day of the limit', () => {
  expect(
    ['PT59S', 'PT3M', 'PT1H2M3S', 'P1DT1S', 'P0D', 'x', undefined].map(durationSeconds)
  ).toEqual([59, 180, 3723, 86401, 0, null, null]);
  expect(quotaDay(new Date('2026-12-28T07:59:00Z'))).toBe('2026-12-27');
  expect(quotaDay(new Date('2026-12-28T08:00:00Z'))).toBe('2026-12-28');
});
