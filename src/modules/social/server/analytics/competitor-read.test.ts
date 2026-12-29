import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (text: string) => text }));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0', META_APP_SECRET: 'secret' }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCompetitor: { updateMany: vi.fn() },
    competitorSnapshot: { create: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { isReel, parseCompetitorMedia } from './competitor-media';
import { readCompetitor, UnreadableAccountError } from './competitor-read';

const fetchMock = vi.fn();
const CHANNEL = { internalId: '17841', accessToken: 'EAAtoken' };
const ACCOUNT = { id: 'comp-1', externalId: '@Rival.Shop' };
const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
const found = (media: object[]) =>
  answer({ business_discovery: { followers_count: 1000, media_count: 9, media: { data: media } } });
const asked = () => fetchMock.mock.calls.map(([url]) => new URL(url).searchParams.get('fields'));
const saved = () =>
  parseCompetitorMedia(
    vi.mocked(prisma.competitorSnapshot.create).mock.calls[0][0].data.recentMedia as never
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', fetchMock);
});

describe('reading another account', () => {
  it('asks for views and the kind of media, and keeps what Instagram leaves out apart from 0', async () => {
    fetchMock.mockResolvedValue(
      found([
        {
          id: 'r1',
          like_count: 5,
          comments_count: 1,
          view_count: 900,
          media_type: 'VIDEO',
          media_product_type: 'REELS',
        },
        { id: 'r2', comments_count: 2, media_type: 'VIDEO', media_product_type: 'REELS' },
        { id: 'p1', like_count: 0, media_type: 'IMAGE', media_product_type: 'FEED' },
      ])
    );
    await readCompetitor(ACCOUNT, CHANNEL);
    expect(asked()).toHaveLength(1);
    expect(asked()[0]).toContain('business_discovery.username(rival.shop)');
    expect(asked()[0]).toContain('view_count');
    const [r1, r2, p1] = saved();
    expect(r1).toMatchObject({ viewCount: 900, likeCount: 5, likesHidden: false });
    expect(r2).toMatchObject({ viewCount: null, likeCount: 0, likesHidden: true });
    expect([r1, r2, p1].map(isReel)).toEqual([true, true, false]);
  });

  it('goes on without the views when Meta does not know that field', async () => {
    fetchMock
      .mockResolvedValueOnce(
        answer(
          { error: { message: 'Tried accessing nonexisting field (view_count)', code: 100 } },
          400
        )
      )
      .mockResolvedValueOnce(found([{ id: 'r1', like_count: 5, media_type: 'VIDEO' }]));
    await readCompetitor(ACCOUNT, CHANNEL);
    expect(asked()[1]).not.toContain('view_count');
    // Without the kind a video counts as a reel.
    expect(saved().map(isReel)).toEqual([true]);
  });

  it.each([
    ['the code', { message: 'Invalid user id', code: 110, error_subcode: 2207013 }],
    [
      'only the words',
      { message: 'x', code: 1, error_user_msg: 'The user with username: rival cannot be found.' },
    ],
  ])('says that a personal account cannot be read, by %s', async (_name, error) => {
    fetchMock.mockImplementation(async () => answer({ error }, 400));
    await expect(readCompetitor(ACCOUNT, CHANNEL)).rejects.toBeInstanceOf(UnreadableAccountError);
    expect(prisma.competitorSnapshot.create).not.toHaveBeenCalled();
    expect(vi.mocked(prisma.socialCompetitor.updateMany).mock.calls[0][0]).toMatchObject({
      where: { id: 'comp-1' },
      data: { lastReadError: expect.stringContaining('personal account') },
    });
  });

  it('does not blame the account for a limit or a missing permission', async () => {
    fetchMock.mockImplementation(async () =>
      answer({ error: { message: 'Application request limit reached', code: 4 } }, 400)
    );
    await expect(readCompetitor(ACCOUNT, CHANNEL)).rejects.not.toBeInstanceOf(
      UnreadableAccountError
    );
    expect(prisma.socialCompetitor.updateMany).not.toHaveBeenCalled();
  });
});
