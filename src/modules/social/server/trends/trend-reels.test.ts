import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ rights: ['view', 'draft'] as string[] }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/shared/server/rate-limit', () => ({ assertRateLimitOf: vi.fn() }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../ai/ai-settings.service', () => ({ aiSettingsService: { isTextConfigured: vi.fn() } }));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn() }));
vi.mock('../ai/campaign-theme.service', () => ({ brandKitText: vi.fn() }));
vi.mock('../ai/weekly-plan.context', () => ({ loadUsedTopics: vi.fn() }));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { approvalNeeded: vi.fn() },
}));
vi.mock('../posts/post.service', () => ({ postService: { create: vi.fn() } }));
vi.mock('../analytics/competitor-read', () => ({
  readCompetitor: vi.fn(),
  UnreadableAccountError: class UnreadableAccountError extends Error {},
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    createMany: vi.fn(),
    upsert: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  });
  const prisma = {
    organization: model(),
    socialClientMember: { findMany: vi.fn() },
    socialCustomer: model(),
    socialIntegration: model(),
    socialCompetitor: model(),
    socialPost: model(),
    socialTrendItem: model(),
    socialTrendIdeaSet: model(),
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  return { prisma };
});

import { DELETE as unfollow } from '@/app/api/social/trends/accounts/[id]/route';
import { POST as follow } from '@/app/api/social/trends/accounts/route';
import { GET as listReels } from '@/app/api/social/trends/reels/route';
import { POST as ownVersion } from '@/app/api/social/trends/reels/version/route';
import { getCurrentUser } from '@/modules/auth/server/session';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';
import { OWN_VERSION_START } from '../../config/trends';
import { isOnHold } from '../../config/hold';
import type { OwnVersion, TrendReelsResponse } from '../../types/trend-reels';
import { aiSettingsService } from '../ai/ai-settings.service';
import { brandKitText } from '../ai/campaign-theme.service';
import { askClaude } from '../ai/claude.client';
import { loadUsedTopics } from '../ai/weekly-plan.context';
import { readCompetitor, UnreadableAccountError } from '../analytics/competitor-read';
import { postService } from '../posts/post.service';
import { copiesText } from './own-version';
import { trendService } from './trend.service';

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;
const mocked = (fn: unknown) => fn as Mock;

const NOW = new Date('2026-12-28T06:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const BASE = 'https://social.example.com/api/social/trends';

function request(path: string, method = 'GET', body?: object, client = 'client-a') {
  return new NextRequest(`${BASE}${path}?client=${client}`, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

function signInAs(role: 'OWNER' | 'MEMBER', rights = ['view', 'draft']) {
  session.rights = rights;
  mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  });
}

const CAPTION = 'Three mistakes everybody makes when they wash a silk saree at home';
function media(id: string, fields: Record<string, unknown> = {}) {
  return {
    id,
    caption: `Reel ${id}`,
    likeCount: 100,
    commentsCount: 0,
    viewCount: null,
    mediaType: 'VIDEO',
    productType: 'REELS',
    permalink: `https://www.instagram.com/reel/${id}/`,
    timestamp: daysAgo(10).toISOString(),
    thumbnailUrl: 'https://scontent.cdninstagram.com/a.jpg',
    ...fields,
  };
}
const RIVAL = {
  id: 'comp-1',
  name: 'Rival Shop',
  externalId: '@Rival.Shop',
  platform: 'instagram',
  lastReadError: null,
  snapshots: [
    {
      date: daysAgo(0.3),
      recentMedia: [
        ...Array.from({ length: 9 }, (_, index) => media(`n${index}`)),
        media('top', {
          likeCount: 310,
          viewCount: 45000,
          caption: CAPTION,
          timestamp: daysAgo(3).toISOString(),
        }),
        media('hidden', { likeCount: 0, likesHidden: true }),
        media('old', { timestamp: daysAgo(45).toISOString() }),
        media('photo', { mediaType: 'IMAGE', productType: 'FEED', likeCount: 900 }),
      ],
    },
  ],
};
const PERSONAL = {
  id: 'comp-2',
  name: '@somebody',
  externalId: 'somebody',
  platform: 'instagram',
  lastReadError: 'Instagram does not let apps read @somebody.',
  snapshots: [],
};
const ITEM = {
  id: 'item-1',
  origin: 'COMPETITOR',
  refId: 'comp-1',
  title: CAPTION,
  link: 'https://www.instagram.com/reel/top/',
  sourceName: '@rival.shop',
  excerpt: null,
  kind: 'TOPIC',
  region: 'UNKNOWN',
  detail: 'Reel or video. 3.1x',
};
const ANSWER = {
  hookType: 'mistakes to avoid',
  whyItWorked: 'It probably names a problem many people have.',
  hook: 'Your wool shawl hates your hanger',
  format: 'reel',
  caption: 'A shawl loses its shape on a hanger. Fold it with paper instead.',
  similarTopic: 0,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  signInAs('MEMBER');
  for (const model of Object.values(db)) {
    model.findMany?.mockResolvedValue([]);
    model.findFirst?.mockResolvedValue(null);
    model.findUnique?.mockResolvedValue(null);
    model.count?.mockResolvedValue(0);
    model.updateMany?.mockResolvedValue({ count: 1 });
    model.createMany?.mockResolvedValue({ count: 1 });
    model.deleteMany?.mockResolvedValue({ count: 1 });
  }
  mocked(prisma.$transaction).mockImplementation(async (work: (tx: unknown) => unknown) =>
    work(prisma)
  );
  mocked(prisma.$queryRaw).mockResolvedValue([{ id: 'client-a' }]);
  db.socialClientMember.findMany.mockImplementation(async () => [
    { customerId: 'client-a', permissions: session.rights },
  ]);
  db.organization.findUnique.mockResolvedValue({ timeZone: 'Asia/Kolkata' });
  db.socialCustomer.findFirst.mockImplementation(
    async ({ where }: { where: { id: string; organizationId: string } }) =>
      where.organizationId === 'org-a' && where.id === 'client-a' ? { name: 'Client A' } : null
  );
  db.socialCompetitor.findMany.mockResolvedValue([RIVAL, PERSONAL]);
  db.socialCompetitor.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id === 'comp-1' ? RIVAL : null
  );
  db.socialCompetitor.create.mockResolvedValue({ id: 'comp-9', externalId: 'newone' });
  db.socialIntegration.count.mockResolvedValue(1);
  db.socialIntegration.findFirst.mockResolvedValue({ id: 'ig', internalId: '1', accessToken: 'x' });
  db.socialTrendItem.findUnique.mockResolvedValue(ITEM);
  mocked(aiSettingsService.isTextConfigured).mockResolvedValue(true);
  mocked(brandKitText).mockResolvedValue('Wool shawls from Jaipur');
  mocked(loadUsedTopics).mockResolvedValue([]);
  mocked(askClaude).mockResolvedValue(ANSWER);
});
afterEach(() => vi.useRealTimers());

const page = async (path = '/reels') =>
  (await (await listReels(request(path))).json()) as TrendReelsResponse;
const make = (body: object = {}) =>
  ownVersion(request('/reels/version', 'POST', { accountId: 'comp-1', reelId: 'top', ...body }));

describe('who may do what', () => {
  const all = (client?: string) =>
    Promise.all([
      follow(request('/accounts', 'POST', { username: 'newone' }, client)),
      unfollow(request('/accounts/comp-1', 'DELETE', undefined, client), withId('comp-1')),
      ownVersion(request('/reels/version', 'POST', { accountId: 'comp-1', reelId: 'top' }, client)),
    ]);

  it('a member without the draft right only looks', async () => {
    signInAs('MEMBER', ['view']);
    expect((await listReels(request('/reels'))).status).toBe(200);
    expect((await all()).map((answer) => answer.status)).toEqual([404, 404, 404]);
    expect(readCompetitor).not.toHaveBeenCalled();
    expect(askClaude).not.toHaveBeenCalled();
  });

  it('nobody reaches another client', async () => {
    for (const role of ['MEMBER', 'OWNER'] as const) {
      signInAs(role);
      expect((await listReels(request('/reels', 'GET', undefined, 'client-b'))).status).toBe(404);
      expect((await all('client-b')).map((answer) => answer.status)).toEqual([404, 404, 404]);
    }
    expect(db.socialCompetitor.deleteMany).not.toHaveBeenCalled();
  });

  it('asks only for accounts of this client', async () => {
    await page();
    await make();
    await unfollow(request('/accounts/comp-1', 'DELETE'), withId('comp-1'));
    const own = { organizationId: 'org-a', customerId: 'client-a', platform: 'instagram' };
    expect(db.socialCompetitor.findMany.mock.calls[0][0].where).toEqual(own);
    expect(db.socialCompetitor.findFirst.mock.calls[0][0].where).toEqual({ ...own, id: 'comp-1' });
    expect(db.socialCompetitor.deleteMany.mock.calls[0][0].where).toEqual({ ...own, id: 'comp-1' });
  });
});

describe('the reels', () => {
  it('are best against their own usual first, without pictures and old ones', async () => {
    const { reels, accounts } = await page();
    expect(reels[0]).toMatchObject({
      id: 'top',
      handle: 'rival.shop',
      multiple: 3.1,
      views: 45000,
      likes: 310,
      link: 'https://www.instagram.com/reel/top/',
    });
    expect(reels.map(({ id }) => id)).not.toContain('photo');
    expect(reels.map(({ id }) => id)).not.toContain('old');
    // Hidden likes are not 0 likes, and nothing is said about what is usual.
    expect(reels.at(-1)).toMatchObject({ id: 'hidden', likes: null, multiple: null, views: null });
    expect(accounts).toMatchObject([
      { handle: 'rival.shop', problem: null },
      { handle: 'somebody', readAt: null, problem: expect.stringContaining('somebody') },
    ]);
  });

  it('of a few likes by chance never stand before one that clearly did better', async () => {
    const small = {
      ...RIVAL,
      id: 'comp-3',
      snapshots: [
        {
          date: NOW,
          recentMedia: [
            ...Array.from({ length: 9 }, (_, index) => media(`s${index}`, { likeCount: 2 })),
            media('chance', { likeCount: 12 }),
          ],
        },
      ],
    };
    db.socialCompetitor.findMany.mockResolvedValue([small, RIVAL]);
    const { reels } = await page();
    expect(reels[0]).toMatchObject({ id: 'top', multiple: 3.1, isClear: true });
    expect(reels[1]).toMatchObject({ id: 'chance', multiple: 6, isClear: false });
  });

  it('never show a picture address that is not https', async () => {
    const bad = media('x', { thumbnailUrl: 'javascript:alert(1)' });
    db.socialCompetitor.findMany.mockResolvedValue([
      { ...RIVAL, snapshots: [{ date: NOW, recentMedia: [bad] }] },
    ]);
    expect((await page()).reels[0].thumbnailUrl).toBeNull();
  });
});

describe('following an account', () => {
  it('reads it right away', async () => {
    const answer = await follow(
      request('/accounts', 'POST', { username: ' https://www.instagram.com/NewOne/?hl=en ' })
    );
    expect(answer.status).toBe(201);
    expect(db.socialCompetitor.create.mock.calls[0][0].data).toMatchObject({
      organizationId: 'org-a',
      customerId: 'client-a',
      externalId: 'newone',
      platform: 'instagram',
    });
    expect(readCompetitor).toHaveBeenCalledTimes(1);
  });

  it('does not keep a personal account and says why', async () => {
    mocked(readCompetitor).mockRejectedValue(
      new UnreadableAccountError('Only business and creator accounts can be read.')
    );
    const answer = await follow(request('/accounts', 'POST', { username: '@newone' }));
    expect(answer.status).toBe(422);
    expect(JSON.stringify(await answer.json())).toContain('Only business and creator accounts');
    expect(db.socialCompetitor.deleteMany.mock.calls[0][0].where).toEqual({
      id: 'comp-9',
      organizationId: 'org-a',
    });
  });

  it('keeps it when Instagram only did not answer now', async () => {
    mocked(readCompetitor).mockRejectedValue(new Error('limit'));
    const answer = await follow(request('/accounts', 'POST', { username: '@newone' }));
    expect(await answer.json()).toMatchObject({ note: expect.stringContaining('tonight') });
    expect(db.socialCompetitor.deleteMany).not.toHaveBeenCalled();
  });

  it('is limited per workspace, so that Meta answers for publishing too', async () => {
    mocked(assertRateLimitOf).mockRejectedValue(new HttpError(429, 'Later'));
    expect((await follow(request('/accounts', 'POST', { username: '@newone' }))).status).toBe(429);
    expect(mocked(assertRateLimitOf).mock.calls[0][0]).toBe('trends:follow:org-a');
    expect(db.socialCompetitor.create).not.toHaveBeenCalled();
    expect(readCompetitor).not.toHaveBeenCalled();
  });

  it.each([
    ['a name that is none', () => {}, 'two words'],
    ['no connected Instagram', () => db.socialIntegration.findFirst.mockResolvedValue(null), 'ok'],
    ['too many accounts', () => db.socialCompetitor.count.mockResolvedValue(20), 'ok'],
  ])('is refused with %s', async (_name, prepare, username) => {
    prepare();
    expect((await follow(request('/accounts', 'POST', { username }))).status).toBe(400);
    expect(db.socialCompetitor.create).not.toHaveBeenCalled();
  });
});

describe('make our own version', () => {
  it('keeps a new idea before the others', async () => {
    db.socialTrendIdeaSet.findFirst.mockResolvedValue({
      id: 's1',
      version: 'v1',
      ideas: [{ id: 'i0' }],
    });
    const { idea } = (await (await make()).json()) as OwnVersion;
    expect(idea).toMatchObject({ itemId: 'item-1', hook: ANSWER.hook, format: 'reel' });
    expect(idea?.why).toContain('Kind of opening: mistakes to avoid.');
    const write = db.socialTrendIdeaSet.updateMany.mock.calls[0][0];
    expect(write.where).toEqual({ id: 's1', version: 'v1' });
    expect(write.data.ideas.map(({ id }: { id: string }) => id)).toEqual([idea?.id, 'i0']);
    // Nothing is planned or sent from here.
    expect(postService.create).not.toHaveBeenCalled();
  });

  it.each([
    ['words of the original', { caption: `Look: ${CAPTION.toLowerCase()}!` }],
    ['the name of the account', { caption: 'Better than Rival Shop, says everybody here.' }],
    ['a made-up offer', { hook: 'Only 499 rupees today' }],
    ['a link', { caption: 'Order at www.example.com now, we send it.' }],
  ])('keeps nothing with %s', async (_name, fields) => {
    mocked(askClaude).mockResolvedValue({ ...ANSWER, ...fields });
    expect((await make()).status).toBe(422);
    expect(db.socialTrendIdeaSet.createMany).not.toHaveBeenCalled();
  });

  it('does not give sensitive news to the AI', async () => {
    const news = media('top', { caption: 'Three people killed in a road accident' });
    db.socialCompetitor.findFirst.mockResolvedValue({
      ...RIVAL,
      snapshots: [{ date: NOW, recentMedia: [news] }],
    });
    expect((await make()).status).toBe(422);
    expect(askClaude).not.toHaveBeenCalled();
  });

  it.each([
    ['without an AI key', false, {}],
    ['when the team writes it', true, { ai: false }],
  ])('gives the format and the link only, %s', async (_name, configured, body) => {
    mocked(aiSettingsService.isTextConfigured).mockResolvedValue(configured);
    const answer = (await (await make(body)).json()) as OwnVersion;
    expect(answer).toMatchObject({ idea: null, item: { id: 'item-1', link: ITEM.link } });
    expect(askClaude).not.toHaveBeenCalled();
    expect(isOnHold(OWN_VERSION_START)).toBe(true);
  });

  it('is refused for a reel that is not there', async () => {
    expect((await make({ reelId: 'nope' })).status).toBe(404);
    expect((await make({ accountId: 'of-another-client' })).status).toBe(404);
    expect(db.socialTrendItem.upsert).not.toHaveBeenCalled();
  });

  it('saves a reel under the line without a place on the list', async () => {
    db.socialTrendItem.findUnique.mockResolvedValueOnce(null);
    await make({ reelId: 'n1' });
    expect(db.socialTrendItem.upsert.mock.calls[0][0].create).toMatchObject({
      organizationId: 'org-a',
      customerId: 'client-a',
      refId: 'comp-1',
      multiple: null,
    });
  });

  it('keeps the whole text with the reel, so that sensitive news in it is seen later', async () => {
    const caption = `${'Our new shop is open. '.repeat(9)}Three people died in the fire.`;
    db.socialCompetitor.findFirst.mockResolvedValue({
      ...RIVAL,
      snapshots: [{ date: NOW, recentMedia: [media('top', { caption })] }],
    });
    db.socialTrendItem.findUnique.mockResolvedValueOnce(null);
    await make({ ai: false });
    expect(db.socialTrendItem.upsert.mock.calls[0][0].create.excerpt).toContain('died in the fire');
  });

  it('tells whoever films it, in the note that is never published, to use the format only', async () => {
    db.socialTrendItem.findFirst.mockResolvedValue(ITEM);
    mocked(postService.create).mockResolvedValue({ group: 'g1' });
    await trendService
      .makeDraft(
        { organizationId: 'org-a', customerIds: ['client-a'] },
        {
          itemId: 'item-1',
          content: `${OWN_VERSION_START}Text`,
          integrationIds: ['ig'],
          date: '2026-12-30T05:30:00Z',
        },
        'user-1'
      )
      .catch(() => undefined);
    const [, body] = mocked(postService.create).mock.calls[0];
    expect(body.type).toBe('draft');
    expect(JSON.stringify(body)).not.toContain(ITEM.link);
    const { data } = db.socialPost.updateMany.mock.calls[0][0];
    expect(data.approvalStep).toBe('INTERNAL');
    expect(data.description).toContain(ITEM.link);
    expect(data.description).toContain('format only');
  });
});

describe('copied text', () => {
  it('is five words of the original in a row, in any script', () => {
    expect(copiesText(CAPTION, 'EVERYBODY makes, when they wash it')).toBe(true);
    expect(copiesText(CAPTION, 'Mistakes with a silk saree')).toBe(false);
    expect(copiesText('घर पर साड़ी कैसे धोएं आज', 'सीखें: घर पर साड़ी कैसे धोएं')).toBe(true);
    expect(copiesText('Diwali sale', 'Our Diwali sale is on')).toBe(false);
    expect(copiesText(null, 'Anything')).toBe(false);
  });

  it('is seen through the bold letters that many captions use', () => {
    const bold = 'Never wash your saree at home'.replace(/[a-z]/g, (letter) =>
      String.fromCodePoint(0x1d5ee + letter.charCodeAt(0) - 97)
    );
    expect(copiesText(bold, 'Never wash your saree at home')).toBe(true);
  });
});
