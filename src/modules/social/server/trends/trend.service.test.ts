import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ rights: ['view', 'draft'] as string[] }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../ai/ai-settings.service', () => ({
  aiSettingsService: { isTextConfigured: vi.fn() },
}));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn() }));
vi.mock('../ai/campaign-theme.service', () => ({ brandKitText: vi.fn() }));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { approvalNeeded: vi.fn() },
}));
vi.mock('../posts/post.service', () => ({ postService: { create: vi.fn() } }));
vi.mock('../autoposts/rss-feed', () => ({ fetchFeed: vi.fn() }));
vi.mock('./google-trends', () => ({ fetchGoogleTrends: vi.fn() }));
vi.mock('./youtube-trends.service', () => ({ youtubeTrendsService: { refresh: vi.fn() } }));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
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
      socialCompetitor: model(),
      socialPost: model(),
      socialExternalPost: model(),
      socialTrendItem: model(),
      socialTrendSource: model(),
      socialTrendMark: model(),
      socialTrendIdeaSet: model(),
    },
  };
});

import { DELETE as deleteFeed } from '@/app/api/social/trends/feeds/[id]/route';
import { GET as listFeeds, POST as addFeed } from '@/app/api/social/trends/feeds/route';
import { PATCH as markItem } from '@/app/api/social/trends/[id]/route';
import { POST as makeDraft } from '@/app/api/social/trends/drafts/route';
import { POST as suggest } from '@/app/api/social/trends/ideas/route';
import { GET as listTrends, POST as addTrend } from '@/app/api/social/trends/route';
import { getCurrentUser } from '@/modules/auth/server/session';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { GOOGLE_FAILED_LINE } from '../../config/trends';
import type { TrendsResponse } from '../../types/trend';
import { aiSettingsService } from '../ai/ai-settings.service';
import { brandKitText } from '../ai/campaign-theme.service';
import { askClaude } from '../ai/claude.client';
import { fetchFeed } from '../autoposts/rss-feed';
import { notificationService } from '../notifications/notification.service';
import { postService } from '../posts/post.service';
import { fetchGoogleTrends } from './google-trends';
import { trendReadService } from './trend-read.service';
import { trendService } from './trend.service';

type Mock = ReturnType<typeof vi.fn>;
const db = prisma as unknown as Record<string, Record<string, Mock>>;
const mocked = (fn: unknown) => fn as Mock;

const NOW = new Date('2026-12-27T06:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const BASE = 'https://social.example.com/api/social/trends';
const SCOPE = { organizationId: 'org-a', customerIds: ['client-a'] };

function request(path: string, method = 'GET', body?: object, client = 'client-a') {
  return new NextRequest(`${BASE}${path}?client=${client}`, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

function signInAs(role: 'OWNER' | 'ADMIN' | 'MEMBER', rights = ['view', 'draft']) {
  session.rights = rights;
  mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  });
}

function item(id: string, fields: Record<string, unknown> = {}) {
  return {
    id,
    organizationId: 'org-a',
    customerId: 'client-a',
    origin: 'MANUAL',
    refId: null,
    title: `Title ${id}`,
    link: `https://example.com/${id}`,
    sourceName: 'example.com',
    excerpt: null,
    kind: 'TOPIC',
    region: 'INDIA',
    itemDate: daysAgo(1),
    dateKnown: true,
    multiple: null,
    detail: null,
    marks: [],
    ...fields,
  };
}
function sourceRow(fields: Record<string, unknown> = {}) {
  return {
    id: 'google',
    organizationId: 'org-a',
    customerId: null,
    origin: 'GOOGLE',
    sourceKey: 'GOOGLE:org-a',
    name: 'Google searches in India',
    url: null,
    region: 'INDIA',
    status: 'OK',
    lastReadAt: daysAgo(0.2),
    lastOkAt: daysAgo(0.2),
    note: null,
    ...fields,
  };
}
const FEED_ROW = sourceRow({
  id: 'feed-1',
  origin: 'FEED',
  sourceKey: 'FEED:1',
  name: 'Trade news',
  url: 'https://news.example.com/feed',
});
const STORED_IDEA = {
  id: 'idea-1',
  itemId: 'm1',
  hook: 'Hook',
  format: 'reel',
  caption: 'Caption',
  why: 'Why',
  similarTo: null,
  isDrafted: false,
};
const DRAFT = {
  itemId: 'm1',
  content: 'Caption',
  integrationIds: ['ig-a'],
  date: '2026-12-29T05:30:00Z',
};

/** Answers the item queries of the page as the database would. */
function showItems(...rows: ReturnType<typeof item>[][]) {
  db.socialTrendItem.findMany.mockImplementation(
    async ({
      where: { origin, refId, multiple },
      take,
    }: {
      where: { origin?: string; refId?: { in: string[] }; multiple?: object };
      take?: number;
    }) =>
      rows
        .flat()
        .filter(
          (row) =>
            (!origin || row.origin === origin) &&
            (!refId || refId.in.includes(String(row.refId))) &&
            (!multiple || row.multiple !== null)
        )
        .sort((a, b) => b.itemDate.getTime() - a.itemDate.getTime())
        .slice(0, take)
  );
}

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
    model.upsert?.mockResolvedValue({});
    model.updateMany?.mockResolvedValue({ count: 1 });
    model.deleteMany?.mockResolvedValue({ count: 1 });
  }
  db.socialClientMember.findMany.mockImplementation(async () => [
    { customerId: 'client-a', permissions: session.rights },
  ]);
  db.organization.findUnique.mockResolvedValue({ timeZone: 'Asia/Kolkata' });
  db.socialCustomer.findFirst.mockImplementation(
    async ({ where }: { where: { id: string; organizationId: string } }) =>
      where.organizationId === 'org-a' && where.id === 'client-a' ? { name: 'Client A' } : null
  );
  db.socialTrendSource.findMany.mockResolvedValue([sourceRow(), FEED_ROW]);
  db.socialTrendSource.create.mockResolvedValue({ ...FEED_ROW });
  db.socialTrendItem.findFirst.mockResolvedValue(item('m1'));
  mocked(aiSettingsService.isTextConfigured).mockResolvedValue(true);
  mocked(brandKitText).mockResolvedValue('Saree shop');
  mocked(postService.create).mockResolvedValue({ group: 'group-1' });
  mocked(notificationService.approvalNeeded).mockResolvedValue(null);
});
afterEach(() => vi.useRealTimers());

const page = async () => (await (await listTrends(request(''))).json()) as TrendsResponse;

describe('who may do what', () => {
  it('a member without the draft right only looks', async () => {
    signInAs('MEMBER', ['view']);
    expect((await listTrends(request(''))).status).toBe(200);
    const answers = await Promise.all([
      addTrend(request('', 'POST', {})),
      markItem(request('/m1', 'PATCH', { dismissed: true }), withId('m1')),
      suggest(request('/ideas', 'POST', {})),
      makeDraft(request('/drafts', 'POST', DRAFT)),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404, 404]);
    expect(askClaude).not.toHaveBeenCalled();
    expect(postService.create).not.toHaveBeenCalled();
  });

  it('nobody reaches another client, and a member not even its name', async () => {
    const other = 'client-b';
    for (const role of ['MEMBER', 'OWNER'] as const) {
      signInAs(role);
      const answers = await Promise.all([
        listTrends(request('', 'GET', undefined, other)),
        markItem(request('/m1', 'PATCH', { dismissed: true }, other), withId('m1')),
        suggest(request('/ideas', 'POST', {}, other)),
        makeDraft(request('/drafts', 'POST', DRAFT, other)),
      ]);
      expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404, 404]);
    }
    expect(db.socialTrendItem.findMany).not.toHaveBeenCalled();
    expect(db.socialTrendMark.upsert).not.toHaveBeenCalled();
  });

  it('feeds are for owners and admins, inside their own workspace', async () => {
    const feed = { name: 'News', url: 'https://news.example.com/feed', region: 'INDIA' };
    expect((await listFeeds()).status).toBe(403);
    expect((await addFeed(request('/feeds', 'POST', feed))).status).toBe(403);
    expect((await deleteFeed(request('/feeds/f', 'DELETE'), withId('feed-1'))).status).toBe(403);
    expect(fetchFeed).not.toHaveBeenCalled();

    signInAs('ADMIN');
    mocked(fetchFeed).mockResolvedValue({ title: null, items: [] });
    expect((await addFeed(request('/feeds', 'POST', feed))).status).toBe(201);
    expect(db.socialTrendSource.create.mock.calls[0][0].data.organizationId).toBe('org-a');
    db.socialTrendSource.deleteMany.mockResolvedValue({ count: 0 });
    expect((await deleteFeed(request('/feeds/f', 'DELETE'), withId('other-org'))).status).toBe(404);
    expect(db.socialTrendSource.deleteMany.mock.calls[0][0].where).toEqual({
      id: 'other-org',
      organizationId: 'org-a',
      origin: 'FEED',
    });
  });

  it('a feed that cannot be read is not kept', async () => {
    signInAs('ADMIN');
    mocked(fetchFeed).mockRejectedValue(new HttpError(400, 'The link is not an RSS or Atom feed'));
    const answer = await addFeed(
      request('/feeds', 'POST', { name: 'X', url: 'https://x.example.com/', region: 'INDIA' })
    );
    expect(answer.status).toBe(400);
    expect(db.socialTrendSource.deleteMany).toHaveBeenCalledTimes(1);
  });
});

describe('the page', () => {
  it('asks only for items of this client and those of the whole workspace', async () => {
    await page();
    const queries = db.socialTrendItem.findMany.mock.calls.map(([query]) => query.where);
    expect(queries.map((where) => where.origin)).toEqual([
      'MANUAL',
      'COMPETITOR',
      'OWN_POST',
      'FEED',
      'GOOGLE',
    ]);
    for (const where of queries) {
      expect(where).toMatchObject({
        organizationId: 'org-a',
        OR: [
          { customerId: 'client-a' },
          // An item for one client can never pass as one for all.
          { customerId: null, origin: { in: ['GOOGLE', 'FEED'] } },
        ],
        marks: { none: { customerId: 'client-a', dismissedAt: { not: null } } },
        itemDate: { gte: daysAgo(30) },
      });
    }
    expect(db.socialTrendSource.findMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-a',
      OR: [{ customerId: 'client-a' }, { customerId: null }],
    });
  });

  it('sinks what may be over and drops items whose source is gone or under the line', async () => {
    db.socialCompetitor.findMany.mockResolvedValue([{ id: 'comp-1', externalId: 'rival' }]);
    const competitor = { origin: 'COMPETITOR', refId: 'comp-1', multiple: 2.4 };
    showItems([
      item('fading', { itemDate: daysAgo(20) }),
      item('new', { itemDate: daysAgo(2) }),
      item('good', { ...competitor, itemDate: daysAgo(3) }),
      item('not-followed', { ...competitor, refId: 'comp-gone' }),
      item('under', { ...competitor, multiple: null }),
      item('removed-feed', { origin: 'FEED', refId: 'feed-gone', customerId: null }),
      item('feed', { origin: 'FEED', refId: 'feed-1', customerId: null, itemDate: daysAgo(4) }),
    ]);
    const { items } = await page();
    expect(items.map(({ id, isFading }) => [id, isFading])).toEqual([
      ['new', false],
      ['good', false],
      ['feed', false],
      ['fading', true],
    ]);
  });

  it('busy feeds never push out a trend added by hand or a post of a competitor', async () => {
    db.socialCompetitor.findMany.mockResolvedValue([{ id: 'comp-1', externalId: 'rival' }]);
    const feed = { origin: 'FEED', refId: 'feed-1', customerId: null, itemDate: daysAgo(0.1) };
    showItems([
      ...Array.from({ length: 400 }, (_, index) => item(`feed-${index}`, feed)),
      item('by-hand', { itemDate: daysAgo(5) }),
      item('rival', {
        origin: 'COMPETITOR',
        refId: 'comp-1',
        multiple: 3,
        itemDate: daysAgo(6),
      }),
    ]);
    const { items } = await page();
    expect(items.slice(-2).map(({ id }) => id)).toEqual(['by-hand', 'rival']);
    expect(items.length).toBeLessThan(400);
  });

  it('keeps Google searches apart until the AI picked them', async () => {
    const google = { origin: 'GOOGLE', customerId: null };
    showItems(
      [],
      [
        item('cricket', google),
        item('kites', { ...google, marks: [{ fits: true, fitReason: 'They sell kites' }] }),
      ]
    );
    const { items, searches, googleNote } = await page();
    expect(items.map((entry) => entry.id)).toEqual(['kites']);
    expect(searches).toHaveLength(2);
    expect(googleNote).toBeNull();
  });

  it.each([
    ['failed', { status: 'FAILED' }],
    ['was read long ago', { lastOkAt: daysAgo(2) }],
  ])('says so when the Google read %s, and shows no search', async (_name, fields) => {
    db.socialTrendSource.findMany.mockResolvedValue([sourceRow(fields)]);
    showItems([], [item('old-search', { origin: 'GOOGLE', customerId: null })]);
    const answer = await page();
    expect(answer).toMatchObject({ googleNote: GOOGLE_FAILED_LINE, searches: [], items: [] });
  });

  it('works without an AI key', async () => {
    mocked(aiSettingsService.isTextConfigured).mockResolvedValue(false);
    showItems([item('m1')]);
    expect(await page()).toMatchObject({ aiReady: false, items: [{ id: 'm1' }], ideas: null });
    expect((await suggest(request('/ideas', 'POST', {}))).status).toBe(400);
    expect(askClaude).not.toHaveBeenCalled();
  });

  it('shows occasions apart from the trends', async () => {
    const { occasions, items } = await page();
    expect(occasions[0]).toEqual({
      id: 'new-year',
      name: 'New Year',
      date: '2027-01-01',
      daysUntil: 5,
    });
    expect(items).toEqual([]);
  });
});

describe('trends added by hand', () => {
  const body = {
    title: 'Hard cut',
    link: 'https://www.instagram.com/reel/A/',
    date: '2026-12-26',
    kind: 'FORMAT',
    region: 'INDIA',
    note: '',
  };

  it('belong to the client on screen', async () => {
    expect((await addTrend(request('', 'POST', body))).status).toBe(204);
    expect(db.socialTrendItem.upsert.mock.calls[0][0].create).toMatchObject({
      organizationId: 'org-a',
      customerId: 'client-a',
      origin: 'MANUAL',
      kind: 'FORMAT',
      sourceName: 'instagram.com',
      createdById: 'user-1',
    });
  });

  it.each([
    ['no link', { link: '' }],
    ['a script as link', { link: 'javascript:alert(1)' }],
    ['a day to come', { date: '2026-12-28' }],
    ['a day too long ago', { date: '2026-11-01' }],
  ])('are refused with %s', async (_name, fields) => {
    expect((await addTrend(request('', 'POST', { ...body, ...fields }))).status).toBe(400);
    expect(db.socialTrendItem.upsert).not.toHaveBeenCalled();
  });

  it('are on the list once, and come back after they were hidden', async () => {
    const known = { id: 'm1', itemDate: daysAgo(3), marks: [] as object[] };
    db.socialTrendItem.findUnique.mockResolvedValue(known);
    expect((await addTrend(request('', 'POST', body))).status).toBe(409);
    db.socialTrendItem.findUnique.mockResolvedValue({ ...known, marks: [{ dismissedAt: NOW }] });
    expect((await addTrend(request('', 'POST', body))).status).toBe(204);
    expect(db.socialTrendMark.updateMany).toHaveBeenCalledWith({
      where: { itemId: 'm1', customerId: 'client-a' },
      data: { dismissedAt: null },
    });
  });

  it('can be added again when the old one is no longer shown', async () => {
    db.socialTrendItem.findUnique.mockResolvedValue({
      id: 'm1',
      itemDate: daysAgo(40),
      marks: [],
    });
    expect((await addTrend(request('', 'POST', body))).status).toBe(204);
    expect(db.socialTrendItem.upsert.mock.calls[0][0].update).toMatchObject({
      itemDate: new Date('2026-12-26T00:00:00Z'),
    });
  });

  it('are hidden for one client only', async () => {
    await markItem(request('/m1', 'PATCH', { dismissed: true }), withId('m1'));
    expect(db.socialTrendItem.findFirst.mock.calls[0][0].where).toMatchObject({
      id: 'm1',
      organizationId: 'org-a',
      OR: [{ customerId: 'client-a' }, { customerId: null }],
    });
    expect(db.socialTrendMark.upsert.mock.calls[0][0].where).toEqual({
      itemId_customerId: { itemId: 'm1', customerId: 'client-a' },
    });
    db.socialTrendItem.findFirst.mockResolvedValue(null);
    const answer = await markItem(request('/x', 'PATCH', { dismissed: true }), withId('x'));
    expect(answer.status).toBe(404);
  });
});

describe('ideas', () => {
  const answer = {
    fittingSearches: [{ trendId: 'T2', reason: 'They sell kites' }],
    ideas: [
      { trendId: 'T1', hook: 'Hook one', format: 'reel', caption: 'A caption', why: 'Fits' },
      { trendId: 'T7', hook: 'No item', format: 'reel', caption: 'Another text', why: 'Fits' },
    ].map((idea) => ({ ...idea, similarTopic: 0 })),
  };

  it('come from what is stored, without sensitive news, and are kept with their item', async () => {
    showItems(
      [item('m1'), item('bad', { title: 'Actor dies at 54' })],
      [item('kites', { origin: 'GOOGLE', customerId: null })]
    );
    mocked(askClaude).mockResolvedValue(answer);
    await trendService.suggest(SCOPE);
    const asked = mocked(askClaude).mock.calls[0][0];
    expect(asked).toMatchObject({ scope: SCOPE, feature: 'trend-ideas' });
    expect(asked.input).toContain('T1 |');
    expect(asked.input).not.toContain('Actor dies');
    const { create } = db.socialTrendIdeaSet.upsert.mock.calls[0][0];
    expect(create).toMatchObject({ customerId: 'client-a', leftOut: 1, ideas: [{ itemId: 'm1' }] });
    expect(create.ideas).toHaveLength(1);
    expect(db.socialTrendMark.upsert.mock.calls[0][0].create).toEqual({
      itemId: 'kites',
      customerId: 'client-a',
      fits: true,
      fitReason: 'They sell kites',
    });
  });

  it('stay as they were when no new one may be shown', async () => {
    showItems([item('m1')]);
    mocked(askClaude).mockResolvedValue({ fittingSearches: [], ideas: [answer.ideas[1]] });
    await expect(trendService.suggest(SCOPE)).rejects.toMatchObject({ status: 422 });
    expect(db.socialTrendIdeaSet.upsert).not.toHaveBeenCalled();
  });

  it('cost nothing when there is nothing to work with', async () => {
    await expect(trendService.suggest(SCOPE)).rejects.toMatchObject({ status: 400 });
    expect(askClaude).not.toHaveBeenCalled();
  });
});

describe('make draft', () => {
  const set = (fields = {}) => ({
    id: 's1',
    version: 'v1',
    ideas: [{ ...STORED_IDEA, ...fields }],
  });

  it('makes a draft in internal review, never a scheduled post', async () => {
    db.socialTrendIdeaSet.findFirst.mockResolvedValue(set());
    const answer = await makeDraft(request('/drafts', 'POST', { ...DRAFT, ideaId: 'idea-1' }));
    expect(await answer.json()).toEqual({ group: 'group-1' });
    const [scope, body, method] = mocked(postService.create).mock.calls[0];
    expect(scope).toEqual(SCOPE);
    expect(body).toMatchObject({ type: 'draft', posts: [{ integrationId: 'ig-a' }] });
    expect(method).toBe('AI');
    expect(db.socialPost.updateMany.mock.calls[0][0]).toMatchObject({
      where: { organizationId: 'org-a', customerId: 'client-a', group: 'group-1' },
      data: { approvalStep: 'INTERNAL', description: 'Reel. Opens with: Hook' },
    });
    expect(notificationService.approvalNeeded).toHaveBeenCalledWith(
      'org-a',
      'client-a',
      'group-1',
      'INTERNAL',
      // So that they get no email about their own draft.
      'user-1'
    );
  });

  it('uses an idea once, and gives it back when the draft could not be made', async () => {
    db.socialTrendIdeaSet.findFirst.mockResolvedValue(set({ isDrafted: true }));
    await expect(
      trendService.makeDraft(SCOPE, { ...DRAFT, ideaId: 'idea-1' }, 'user-1')
    ).rejects.toMatchObject({ status: 409 });
    expect(postService.create).not.toHaveBeenCalled();

    db.socialTrendIdeaSet.findFirst
      .mockResolvedValueOnce(set())
      .mockResolvedValueOnce(set())
      .mockResolvedValueOnce(set({ isDrafted: true }));
    mocked(postService.create).mockRejectedValue(new HttpError(404, 'Not found'));
    await expect(
      trendService.makeDraft(SCOPE, { ...DRAFT, ideaId: 'idea-1' }, 'user-1')
    ).rejects.toMatchObject({ status: 404 });
    const writes = db.socialTrendIdeaSet.updateMany.mock.calls.map(
      ([query]) => query.data.ideas[0].isDrafted
    );
    expect(writes).toEqual([true, false]);
    expect(db.socialPost.updateMany).not.toHaveBeenCalled();
  });

  it('refuses an item of another client and an idea of another item', async () => {
    db.socialTrendIdeaSet.findFirst.mockResolvedValue(set({ itemId: 'm2' }));
    await expect(
      trendService.makeDraft(SCOPE, { ...DRAFT, ideaId: 'idea-1' }, 'user-1')
    ).rejects.toMatchObject({ status: 404 });
    db.socialTrendItem.findFirst.mockResolvedValue(null);
    await expect(trendService.makeDraft(SCOPE, DRAFT, 'user-1')).rejects.toMatchObject({
      status: 404,
    });
    expect(postService.create).not.toHaveBeenCalled();
  });
});

describe('the daily read', () => {
  const saved = () => db.socialTrendItem.upsert.mock.calls.map(([query]) => query.create);
  const states = () => [
    ...db.socialTrendSource.upsert.mock.calls.map(([query]) => query.create),
    ...db.socialTrendSource.updateMany.mock.calls.map(([query]) => ({
      ...query.where,
      ...query.data,
    })),
  ];

  beforeEach(() => {
    db.socialCustomer.findMany.mockResolvedValue([
      { id: 'client-a', organizationId: 'org-a' },
      { id: 'client-b', organizationId: 'org-b' },
    ]);
    // Known Google rows, then the feeds.
    db.socialTrendSource.findMany.mockImplementation(async ({ where }: { where: object }) =>
      'origin' in where
        ? [
            { ...FEED_ROW, lastReadAt: daysAgo(1) },
            { ...FEED_ROW, id: 'feed-2', name: 'Broken', lastReadAt: daysAgo(1) },
          ]
        : []
    );
    mocked(fetchGoogleTrends).mockResolvedValue([
      { title: 'kites', link: 'https://trends.google.com/x', date: NOW, traffic: '200+' },
    ]);
    mocked(fetchFeed).mockResolvedValue({ title: null, items: [] });
  });

  it('asks Google once and stores the searches per workspace, without a client', async () => {
    await trendReadService.run(NOW);
    expect(fetchGoogleTrends).toHaveBeenCalledTimes(1);
    expect(saved()).toMatchObject([
      { organizationId: 'org-a', customerId: null, origin: 'GOOGLE', region: 'INDIA' },
      { organizationId: 'org-b', customerId: null, origin: 'GOOGLE', region: 'INDIA' },
    ]);
  });

  it('goes on after a failed feed, notes it at that feed, and asks for another try', async () => {
    mocked(fetchFeed)
      .mockRejectedValueOnce(new HttpError(400, 'Could not reach news.example.com'))
      .mockResolvedValueOnce({
        title: null,
        items: [
          { title: 'New', url: 'https://n.example.com/1', description: 'x'.repeat(900), date: NOW },
          { title: 'Old', url: 'https://n.example.com/2', description: '', date: daysAgo(60) },
        ],
      });
    await expect(trendReadService.run(NOW)).rejects.toThrow('1 feed(s)');
    expect(states()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'feed-1',
          status: 'FAILED',
          note: 'Could not reach news.example.com',
        }),
        expect.objectContaining({ id: 'feed-2', status: 'OK', lastOkAt: NOW }),
      ])
    );
    const feedItems = saved().filter((row) => row.origin === 'FEED');
    expect(feedItems).toMatchObject([{ title: 'New', refId: 'feed-2', organizationId: 'org-a' }]);
    expect(feedItems[0].excerpt.length).toBeLessThanOrEqual(400);
    // Clients are read too.
    expect(db.socialCompetitor.findMany).toHaveBeenCalledTimes(2);
  });

  it('notes a failed Google read without touching the searches', async () => {
    mocked(fetchGoogleTrends).mockRejectedValue(new Error('socket closed'));
    await expect(trendReadService.run(NOW)).rejects.toThrow('Google');
    expect(saved()).toEqual([]);
    expect(states()[0]).toMatchObject({ origin: 'GOOGLE', status: 'FAILED' });
    expect(states()[0].note).not.toContain('socket');
    expect(states()[0].lastOkAt).toBeUndefined();
  });

  it('does not read again what went well a moment ago', async () => {
    db.socialTrendSource.findMany.mockResolvedValue([
      sourceRow(),
      sourceRow({ sourceKey: 'GOOGLE:org-b' }),
    ]);
    await trendReadService.run(NOW);
    expect(fetchGoogleTrends).not.toHaveBeenCalled();
    expect(fetchFeed).not.toHaveBeenCalled();
  });

  it("stores a competitor's strong post for its own client only", async () => {
    const media = Array.from({ length: 10 }, (_, index) => ({
      id: `p${index}`,
      caption: `Post ${index}`,
      likeCount: index === 0 ? 300 : 100,
      commentsCount: 0,
      mediaType: 'VIDEO',
      permalink: `https://www.instagram.com/p/${index}/`,
      timestamp: daysAgo(4 + index).toISOString(),
    }));
    db.socialCompetitor.findMany.mockImplementation(
      async ({ where }: { where: { customerId: string } }) =>
        where.customerId === 'client-a'
          ? [{ id: 'comp-1', externalId: '@Rival', snapshots: [{ date: NOW, recentMedia: media }] }]
          : []
    );
    await trendReadService.run(NOW);
    expect(saved().filter((row) => row.origin === 'COMPETITOR')).toMatchObject([
      {
        organizationId: 'org-a',
        customerId: 'client-a',
        refId: 'comp-1',
        title: 'Post 0',
        multiple: 3,
        region: 'UNKNOWN',
        sourceName: '@rival',
      },
    ]);
    // A competitor that came from another client takes its state along.
    const state = db.socialTrendSource.upsert.mock.calls.find(
      ([query]) => query.where.sourceKey === 'COMPETITOR:comp-1'
    );
    expect(state?.[0].update).toMatchObject({ customerId: 'client-a', status: 'OK' });
    expect(db.socialTrendItem.updateMany.mock.calls[0][0]).toMatchObject({
      where: { customerId: 'client-a', refId: 'comp-1' },
      data: { multiple: null },
    });
  });
});
