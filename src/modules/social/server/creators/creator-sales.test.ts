import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://app.test', SHOPIFY_API_VERSION: '2026-07' }),
}));
const { db, fetchPublicUrl } = vi.hoisted(() => ({ db: {} as FakeDb, fetchPublicUrl: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: Object.assign(db, { $transaction: (steps: unknown) => transactionOf(db)(steps) }),
}));
vi.mock('@/shared/lib/redis', () => ({ redis: { set: async () => 'OK', eval: async () => 1 } }));
vi.mock('@/shared/server/public-fetch', () => ({ fetchPublicUrl }));
vi.mock('../growth/shopify-token', () => ({ resolveStoreToken: async () => 'token' }));
vi.mock('../growth/shopify.service', () => ({}));
vi.mock('../growth/growth.queue', () => ({ enqueuePostSalesSync: vi.fn() }));

import { postSalesService } from '../post-sales/post-sales.service';
import {
  A,
  B,
  gcOf,
  resetDb,
  rowsOf,
  transactionOf,
  viewerOf,
  type FakeDb,
} from './creators.fixture';
import { creatorsService } from './creators.service';

const add = rowsOf(db);
const gc = gcOf(A);
const [CREATOR_KEY, POST_KEY] = ['aaaaaaaaaaa1', 'bbbbbbbbbbb2'];

const visit = (query: string, source = 'direct') => ({
  ...{ source, sourceType: null, utmParameters: null },
  landingPage: `https://asha.in/?${query}`,
});
const fromCreator = visit(`utm_source=creator&utm_content=pp-${CREATOR_KEY}`, 'Instagram');
const fromPost = visit(`utm_content=pp-${POST_KEY}`);
const journey = (firstVisit: unknown, lastVisit: unknown) => ({
  customerJourneySummary: { ready: true, customerOrderIndex: 1, firstVisit, lastVisit },
});
const order = (id: string, extra: object = {}) => ({
  id: `gid://shopify/Order/${id}`,
  ...{ createdAt: '2026-12-20T10:00:00Z', updatedAt: '2026-12-20T10:00:00Z' },
  ...{ cancelledAt: null, test: false, discountCodes: [] as string[] },
  currentTotalPriceSet: { shopMoney: { amount: `${100 * Number(id)}.50`, currencyCode: 'INR' } },
  customerJourneySummary: null,
  ...extra,
});
let orders: ReturnType<typeof order>[];
let whileReading: (() => Promise<unknown>) | null;
const sync = () => postSalesService.syncStore('store-a');
/** [collab, match] per order, in the order of the ids. */
const credits = () =>
  db.socialPostSale!.rows.map((row) => [row.creatorCollabId ?? null, row.creatorMatch ?? null]);

function addPost() {
  db.socialPost!.rows.push({
    ...{ ...A, id: 'post', group: 'p1', state: 'PUBLISHED', parentPostId: null, deletedAt: null },
    ...{ title: null, content: 'Post', integrationId: 'fb', releaseUrl: null },
    integration: { name: 'Asha', providerIdentifier: 'facebook' },
    publishDate: new Date('2026-12-10T10:00:00Z'),
  });
  db.socialSalesCode!.rows.push({
    ...{ ...A, id: 's1', code: 'BOTH', postGroup: 'p1', deletedAt: null },
    createdAt: new Date('2026-12-10T10:00:00Z'),
  });
  add.link(POST_KEY, { kind: 'post', postGroup: 'p1', integrationId: 'fb', utmSource: 'facebook' });
}
function addCreators() {
  add.creator('priya');
  add.creator('kabir');
  add.collab('priya', 'priya', { shortLinkId: `link-${CREATOR_KEY}` });
  add.collab('kabir', 'kabir');
  add.link(CREATOR_KEY);
  add.code('PRIYA10', 'priya');
  add.code('BOTH', 'kabir');
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-28T06:00:00Z') });
  resetDb(db);
  add.store();
  whileReading = null;
  orders = [
    order('1', { discountCodes: ['priya10'] }),
    order('2', { discountCodes: ['BOTH'] }),
    order('3', journey(fromCreator, fromCreator)),
    order('4', journey(fromCreator, fromPost)),
    order('5', journey(fromPost, fromPost)),
    order('6', { discountCodes: ['PRIYA10'], ...journey(fromPost, fromPost) }),
    order('7', { discountCodes: ['PRIYA10'], cancelledAt: '2026-12-21T00:00:00Z' }),
    order('8'),
  ];
  fetchPublicUrl.mockReset().mockImplementation(async (_url: string, init: { body: string }) => {
    const { query } = JSON.parse(init.body).variables as { query: string };
    const [since, before = '9'] = [...query.matchAll(/'([^']+)'/g)].map(([, date]) => date!);
    const nodes = orders.filter((row) => since! <= row.updatedAt && row.updatedAt < before);
    if (nodes.length && whileReading) {
      const work = whileReading;
      whileReading = null;
      await work();
    }
    const data = { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } };
    return { response: new Response(JSON.stringify({ data })) };
  });
});
afterEach(() => vi.useRealTimers());

it('leaves every number of the posts as it is without creators', async () => {
  const summary = () =>
    postSalesService.summary('org-a', 'client-a', { from: '2026-12-01', to: '2026-12-31' });
  addPost();
  await sync();
  const without = await summary();
  expect(without.posts[0]).toMatchObject({ code: { orders: 1 }, lastClick: { orders: 3 } });
  expect(
    credits()
      .flat()
      .every((value) => value === null)
  ).toBe(true);

  resetDb(db);
  add.store();
  addPost();
  addCreators();
  await sync();
  expect(credits()).toContainEqual(['kabir', 'code']);
  const { posts, ...totals } = await summary();
  const { posts: postsWithout, ...totalsWithout } = without;
  expect(totals).toEqual(totalsWithout);
  expect(posts).toEqual(postsWithout);
});

it('gives each order at most one creator, beside what the post got', async () => {
  addPost();
  addCreators();
  await sync();
  expect(credits()).toEqual([
    ['priya', 'code'],
    ['kabir', 'code'],
    ['priya', 'last_click'],
    ['priya', 'first_click'],
    [null, null],
    ['priya', 'code'],
    ['priya', 'code'],
    [null, null],
  ]);
  expect(db.socialPostSale!.rows[1]).toMatchObject({ postGroup: 'p1', creatorCollabId: 'kabir' });
  const { collabs } = await creatorsService.panel(gc, viewerOf());
  const priya = collabs.find((row) => row.id === 'priya')!;
  // Orders 1 and 6 by code, 3 by click; 7 is cancelled and 4 only an earlier click.
  expect(priya.sales).toMatchObject({
    total: { orders: 3, sales: [{ amount: 100.5 + 600.5 + 300.5 }] },
    earlier: { orders: 1, sales: [{ amount: 400.5 }] },
  });
});

it('ignores codes and links of another client', async () => {
  add.creator('priya');
  add.collab('there', 'priya', { ...B, shortLinkId: `link-${CREATOR_KEY}` });
  add.link(CREATOR_KEY, B);
  add.code('PRIYA10', 'there', B);
  await sync();
  expect(
    credits()
      .flat()
      .every((value) => value === null)
  ).toBe(true);
});

describe('a code that comes or goes', () => {
  beforeEach(() => {
    add.creator('priya');
    add.collab('w1', 'priya', { shortLinkId: `link-${CREATOR_KEY}` });
    add.link(CREATOR_KEY);
  });
  const later = () => vi.setSystemTime(Date.now() + 1000);
  const store = () => db.socialShopifyStore!.rows[0]!;

  it('counts for older orders after the next read, and no longer once it is removed', async () => {
    orders = [order('1', { discountCodes: ['PRIYA10'], ...journey(fromCreator, fromCreator) })];
    await sync();
    expect(credits()).toEqual([['w1', 'last_click']]);
    const code = { code: 'PRIYA10', startsOn: '2026-12-15' };
    const { id } = await creatorsService.addCode(gc, 'w1', code);
    later();
    await sync();
    expect(credits()).toEqual([['w1', 'code']]);
    expect(store().postSalesBackfillFrom).toBeNull();

    await creatorsService.removeCode(gc, id);
    expect(credits()).toEqual([[null, null]]);
    later();
    await sync();
    expect(credits()).toEqual([['w1', 'last_click']]);
  });

  it('keeps what was known when Shopify stops telling', async () => {
    orders = [order('1', journey(fromCreator, fromCreator))];
    await sync();
    orders = [order('1', { updatedAt: '2026-12-28T05:00:00Z' })];
    await sync();
    expect(credits()).toEqual([['w1', 'last_click']]);
  });

  it('is read again when it was added while a read was running', async () => {
    orders = [order('1', { discountCodes: ['LATE'] })];
    whileReading = () =>
      creatorsService.addCode(gc, 'w1', { code: 'LATE', startsOn: '2026-12-15' });
    await sync();
    expect(credits()).toEqual([[null, null]]);
    expect(store().postSalesBackfillFrom).toEqual(new Date('2026-12-14T18:30:00Z'));
  });

  it('is not written again when it was removed while a read was running', async () => {
    add.code('GONE', 'w1');
    add.code('STAYS', 'w1');
    orders = [order('1', { discountCodes: ['GONE'] }), order('2', { discountCodes: ['STAYS'] })];
    whileReading = () => creatorsService.removeCode(gc, 'code-GONE');
    await sync();
    expect(credits()).toEqual([
      [null, null],
      ['w1', 'code'],
    ]);
    expect(store().postSalesBackfillFrom).toEqual(new Date('2026-12-01T00:00:00Z'));
  });
});
