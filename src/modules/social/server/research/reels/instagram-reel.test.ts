import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  socialIntegration: { findMany: vi.fn(), findFirst: vi.fn() },
  socialCompetitor: { findMany: vi.fn() },
  socialExternalPost: { findMany: vi.fn() },
}));
const graphGet = vi.hoisted(() => vi.fn());
const syncChannel = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (value: string) => value }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v1' }) }));
vi.mock('../../analytics/competitor-read', () => ({ unreadableMessage: () => 'Not readable' }));
vi.mock('../../analytics/competitor.service', () => ({
  competitorHandle: (value: string) => value,
  competitorService: { syncChannel },
}));
vi.mock('../../integrations/providers/meta/graph-client', async (original) => ({
  ...(await original<object>()),
  graphGet,
}));

import { GraphApiError } from '../../integrations/providers/meta/graph-client';
import {
  findByLink,
  isMetaVideoUrl,
  loadKnownReels,
  NO_VIDEO_GIVEN,
  openMetaVideo,
  reelVideoUrl,
} from './instagram-reel';

const TENANT = { organizationId: 'o1', customerId: 'c1' };
const FILM = 'https://scontent.cdninstagram.com/v/film.mp4?sig=1';

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  db.socialIntegration.findMany.mockResolvedValue([{ id: 'i1', name: 'Aroma', username: 'aroma' }]);
  db.socialIntegration.findFirst.mockResolvedValue({ accessToken: 'token' });
  db.socialExternalPost.findMany.mockResolvedValue([
    {
      id: 'p1',
      integrationId: 'i1',
      externalId: 'm1',
      caption: 'Our chai',
      permalink: 'https://www.instagram.com/reel/OWN12345/',
      thumbnailUrl: null,
      publishedAt: new Date('2026-12-01'),
      likes: 5,
      comments: 1,
      videoViews: 90,
    },
  ]);
  const item = (id: string, over: object) => ({
    id,
    caption: 'Theirs',
    likeCount: 0,
    likesHidden: true,
    commentsCount: 2,
    viewCount: 400,
    mediaType: 'VIDEO',
    productType: 'REELS',
    permalink: `https://www.instagram.com/reel/${id}xxxxx/`,
    timestamp: '2026-12-02T00:00:00Z',
    thumbnailUrl: null,
    ...over,
  });
  db.socialCompetitor.findMany.mockResolvedValue([
    {
      id: 'a1',
      externalId: 'rival.tea',
      snapshots: [
        { recentMedia: [item('t1', {}), item('t2', { productType: 'FEED', mediaType: 'IMAGE' })] },
      ],
    },
  ]);
  syncChannel.mockResolvedValue({ internalId: 'ig', accessToken: 'token' });
});
afterEach(() => vi.unstubAllGlobals());

describe('reels that can be picked', () => {
  it('are those of this client only, without pictures, and need no call to Instagram', async () => {
    const reels = await loadKnownReels(TENANT);
    expect(reels.map(({ key, handle }) => [key, handle])).toEqual([
      ['own:p1', '@aroma'],
      ['competitor:a1:t1', '@rival.tea'],
    ]);
    expect(reels[1].numbers).toEqual({ views: 400, likes: null, comments: 2 });
    expect(db.socialIntegration.findMany.mock.calls[0][0].where).toMatchObject(TENANT);
    expect(db.socialCompetitor.findMany.mock.calls[0][0].where).toMatchObject(TENANT);
    expect(graphGet).not.toHaveBeenCalled();
    expect(findByLink(reels, 'https://instagram.com/p/t1xxxxx?igsh=1')?.key).toBe(
      'competitor:a1:t1'
    );
    expect(findByLink(reels, 'https://instagram.com/reel/unknown1')).toBeNull();
  });
});

describe('reelVideoUrl', () => {
  it('asks for the video of one own reel', async () => {
    const [own] = await loadKnownReels(TENANT);
    graphGet.mockResolvedValue({ id: 'm1', media_url: FILM });
    expect(await reelVideoUrl(TENANT, own)).toBe(FILM);
    expect(graphGet.mock.calls[0][1]).toBe('m1');
    expect(db.socialIntegration.findFirst.mock.calls[0][0].where).toMatchObject(TENANT);
  });

  it('looks for a reel of another account on the next pages', async () => {
    const [, rival] = await loadKnownReels(TENANT);
    const page = (data: object[], after?: string) => ({
      business_discovery: { media: { data, paging: { cursors: { after } } } },
    });
    graphGet
      .mockResolvedValueOnce(page([{ id: 'newer' }], 'NEXT=='))
      .mockResolvedValueOnce(page([{ id: 't1', media_url: FILM }]));
    expect(await reelVideoUrl(TENANT, rival)).toBe(FILM);
    expect(graphGet.mock.calls.map((call) => call[3].fields)).toEqual([
      'business_discovery.username(rival.tea){media.limit(25){id,permalink,media_url}}',
      'business_discovery.username(rival.tea){media.after(NEXT==).limit(25){id,permalink,media_url}}',
    ]);
  });

  it('says what to do when Instagram leaves the video out', async () => {
    const [own, rival] = await loadKnownReels(TENANT);
    graphGet.mockResolvedValue({ id: 'm1' });
    const refusal = { status: 422, message: NO_VIDEO_GIVEN };
    await expect(reelVideoUrl(TENANT, own)).rejects.toMatchObject(refusal);
    await expect(reelVideoUrl(TENANT, rival)).rejects.toMatchObject(refusal);
    graphGet.mockRejectedValue(new GraphApiError('gone', 400, 100));
    await expect(reelVideoUrl(TENANT, own)).rejects.toMatchObject(refusal);
    graphGet.mockRejectedValue(new Error('secret detail with a token'));
    await expect(reelVideoUrl(TENANT, own)).rejects.toMatchObject({
      status: 502,
      message: expect.not.stringContaining('secret'),
    });
  });
});

describe('openMetaVideo', () => {
  it('knows the servers of Meta', () => {
    expect(isMetaVideoUrl(FILM)).toBe(true);
    expect(isMetaVideoUrl('https://video.fdel1-1.fna.fbcdn.net/v/a.mp4')).toBe(true);
    for (const address of [
      'http://scontent.cdninstagram.com/a.mp4',
      'https://cdninstagram.com.evil.example/a.mp4',
      'https://evilfbcdn.net/a.mp4',
      'https://scontent.cdninstagram.com:8443/a.mp4',
      'https://user@scontent.cdninstagram.com/a.mp4',
      'https://169.254.169.254/latest',
      'file:///etc/passwd',
      'nothing',
    ]) {
      expect(isMetaVideoUrl(address), address).toBe(false);
    }
  });

  it('follows a redirect only to another server of Meta', async () => {
    const to = (location: string) => new Response(null, { status: 302, headers: { location } });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(to('https://video.fbcdn.net/b.mp4'))
      .mockResolvedValueOnce(new Response('film', { headers: { 'content-length': '4' } }));
    vi.stubGlobal('fetch', fetch);
    const { body, size } = await openMetaVideo(FILM);
    expect([await new Response(body).text(), size]).toEqual(['film', 4]);

    fetch.mockReset().mockResolvedValueOnce(to('http://169.254.169.254/latest'));
    await expect(openMetaVideo(FILM)).rejects.toMatchObject({ status: 502 });
    expect(fetch).toHaveBeenCalledOnce();
  });
});
