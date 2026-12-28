import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://app.test', SHOPIFY_API_VERSION: '2026-07' }),
}));
const { db, fetchPublicUrl, locks, enqueue } = vi.hoisted(() => ({
  db: {} as Record<string, ReturnType<typeof fakeTable>>,
  fetchPublicUrl: vi.fn(),
  locks: new Map<string, string>(),
  enqueue: vi.fn(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: Object.assign(db, { $transaction: (steps: Promise<unknown>[]) => Promise.all(steps) }),
}));
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    set: async (key: string, value: string) =>
      locks.has(key) ? null : (locks.set(key, value), 'OK'),
    get: async (key: string) => locks.get(key) ?? null,
    del: async (key: string) => locks.delete(key),
    eval: async () => 1,
  },
}));
vi.mock('@/shared/server/public-fetch', () => ({ fetchPublicUrl }));
vi.mock('../growth/shopify-token', () => ({ resolveStoreToken: async () => 'token' }));
vi.mock('../growth/shopify.service', () => ({}));
vi.mock('../growth/growth.queue', () => ({ enqueuePostSalesSync: enqueue }));

import { fakeTable } from './post-sales.fake-db';
import { ORDERS_QUERY } from './post-sales.query';
import { postSalesService } from './post-sales.service';

const NOW = new Date('2026-12-28T06:00:00Z');
const A = { organizationId: 'org-a', customerId: 'client-a' };
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const KEY = 'aaaaaaaaaaa1';

type Node = Record<string, unknown>;
const order = (id: string, extra: Node = {}): Node => ({
  id: `gid://shopify/Order/${id}`,
  createdAt: '2026-12-20T10:00:00Z',
  updatedAt: '2026-12-20T10:00:00Z',
  cancelledAt: null,
  test: false,
  discountCodes: [],
  currentTotalPriceSet: { shopMoney: { amount: '500.00', currencyCode: 'INR' } },
  customerJourneySummary: null,
  ...extra,
});
const visit = (extra: Node = {}) => ({
  source: 'direct',
  sourceType: null,
  landingPage: 'https://asha.in/?email=priya@example.com',
  utmParameters: null,
  ...extra,
});
const journey = (lastVisit: unknown, firstVisit: unknown = lastVisit) => ({
  customerJourneySummary: { ready: true, customerOrderIndex: 1, firstVisit, lastVisit },
});
const click = visit({ landingPage: `https://asha.in/?utm_content=pp-${KEY}` });
const paid = (amount: string) => ({
  currentTotalPriceSet: { shopMoney: { amount, currencyCode: 'INR' } },
});

let pages: Node[][];
let asked: { query: string; variables: Record<string, unknown> }[];
let refuse: (variables: Record<string, unknown>) => { status: number; body: unknown } | null;
const denied = {
  status: 200,
  body: { errors: [{ message: 'Access denied', extensions: { code: 'ACCESS_DENIED' } }] },
};
const throttled = {
  status: 200,
  body: { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] },
};

const addPost = (group: string, extra: Node = {}) =>
  db.socialPost.rows.push({
    ...{
      ...A,
      id: `post-${group}`,
      group,
      state: 'PUBLISHED',
      parentPostId: null,
      deletedAt: null,
    },
    ...{ title: null, content: `Post ${group}`, integrationId: 'fb', releaseUrl: null },
    integration: { name: 'Asha', providerIdentifier: 'facebook' },
    publishDate: new Date('2026-12-10T10:00:00Z'),
    ...extra,
  });
const addCode = (code: string, postGroup: string, extra: Node = {}) =>
  db.socialSalesCode.rows.push({
    ...{ ...A, id: `code-${code}-${postGroup}`, code, postGroup, deletedAt: null },
    createdAt: new Date('2026-12-10T10:00:00Z'),
    ...extra,
  });
const addLink = (trackKey: string, postGroup: string, extra: Node = {}) =>
  db.socialShortLink.rows.push({
    ...{ ...A, id: `link-${trackKey}`, trackKey, postGroup, integrationId: 'fb', kind: 'post' },
    ...{ code: 'abcd1234', targetUrl: 'https://asha.in/', utmSource: 'facebook', clicks: 7 },
    ...{ deletedAt: null, createdAt: new Date('2026-12-10T10:00:00Z') },
    ...extra,
  });
const addStore = (id: string, extra: Node = {}) => {
  const store = {
    ...{ ...A, id, shopDomain: `${id}.myshopify.com`, shopName: 'Asha', timeZone: 'Asia/Kolkata' },
    ...{ primaryUrl: 'https://asha.in', postLinkTracking: false },
    ...{ postSalesSyncedAt: null, postSalesState: null, postSalesError: null },
    ...extra,
  };
  db.socialShopifyStore.rows.push(store);
  return store;
};
const sales = () => db.socialPostSale.rows;
const read = () => postSalesService.summary('org-a', 'client-a', DECEMBER);

let store: ReturnType<typeof addStore>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const table of ['socialPostSale', 'socialPost', 'socialSalesCode', 'socialShortLink']) {
    db[table] = fakeTable();
  }
  db.socialShopifyStore = fakeTable();
  db.socialCustomer = fakeTable();
  db.socialCustomer.rows.push(
    { id: 'client-a', organizationId: 'org-a', deletedAt: null },
    { id: 'client-b', organizationId: 'org-a', deletedAt: null },
    { id: 'client-c', organizationId: 'org-b', deletedAt: null }
  );
  store = addStore('store-a');
  pages = [[]];
  asked = [];
  refuse = () => null;
  locks.clear();
  enqueue.mockReset();
  fetchPublicUrl.mockReset().mockImplementation(async (_url: string, init: { body: string }) => {
    const request = JSON.parse(init.body) as (typeof asked)[number];
    asked.push(request);
    const no = refuse(request.variables);
    if (no) return { response: new Response(JSON.stringify(no.body), { status: no.status }) };
    const page = Number(request.variables.after ?? 0);
    const orders = {
      pageInfo: { hasNextPage: page + 1 < pages.length, endCursor: String(page + 1) },
      nodes: pages[page],
    };
    return { response: new Response(JSON.stringify({ data: { orders } }), { status: 200 }) };
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('reading the orders', () => {
  it('reads 60 days first and later what changed since two days before the last read', async () => {
    pages = [[order('1')], [order('2')], [order('3')]];
    expect(await postSalesService.syncStore('store-a')).toEqual({
      ran: true,
      state: 'ok',
      error: null,
    });
    expect(asked.map((a) => a.variables.after)).toEqual([null, '1', '2']);
    expect(asked[0]!.variables.query).toBe("updated_at:>='2026-10-29T06:00:00.000Z'");
    expect(sales()).toHaveLength(3);
    expect(store.postSalesSyncedAt).toEqual(NOW);

    await postSalesService.syncStore('store-a');
    expect(asked.at(-1)!.variables.query).toBe("updated_at:>='2026-12-26T06:00:00.000Z'");
    expect(sales()).toHaveLength(3);
  });

  it('follows a refund and a cancelled order without counting twice', async () => {
    addPost('p1');
    addLink(KEY, 'p1');
    pages = [[order('1', journey(click)), order('2', journey(click))]];
    await postSalesService.syncStore('store-a');
    expect((await read()).posts[0]!.total).toEqual({
      orders: 2,
      sales: [{ currency: 'INR', amount: 1000 }],
    });

    pages = [
      [
        order('1', { ...journey(click), ...paid('120.50') }),
        order('2', { ...journey(click), cancelledAt: '2026-12-21T00:00:00Z' }),
      ],
    ];
    await postSalesService.syncStore('store-a');
    const after = await read();
    expect(after.posts[0]!.total).toEqual({
      orders: 1,
      sales: [{ currency: 'INR', amount: 120.5 }],
    });
    expect(after.coverage).toEqual({ orders: 1, known: 1, cancelled: 1 });
  });

  it('leaves out test orders', async () => {
    pages = [[order('1', { test: true })]];
    await postSalesService.syncStore('store-a');
    expect(sales()).toEqual([]);
  });

  it('stops after the most pages and goes on from there', async () => {
    pages = Array.from({ length: 5 }, (_, i) => [
      order(String(i), { updatedAt: `2026-12-0${i + 1}T00:00:00Z` }),
    ]);
    const capped = await postSalesService.syncStore('store-a', { maxPages: 3 });
    expect(capped.state).toBe('capped');
    expect(sales()).toHaveLength(3);
    await postSalesService.syncStore('store-a');
    expect(asked.at(-5)!.variables.query).toBe("updated_at:>='2026-12-03T00:00:00.000Z'");
    expect(store.postSalesState).toBe('ok');
  });

  it('asks for codes only when Shopify refuses the visits, and keeps what it knew', async () => {
    addPost('p1');
    addLink(KEY, 'p1');
    addCode('REEL10', 'p1');
    pages = [[order('1', journey(click))]];
    await postSalesService.syncStore('store-a');

    refuse = ({ journey: wanted }) => (wanted ? denied : null);
    pages = [[order('1', paid('400')), order('2', { discountCodes: ['reel10'] })]];
    expect(await postSalesService.syncStore('store-a')).toMatchObject({ state: 'codes_only' });
    expect(asked.slice(-2).map((a) => a.variables.journey)).toEqual([true, false]);
    expect((await read()).posts[0]).toMatchObject({
      lastClick: { orders: 1, sales: [{ amount: 400 }] },
      code: { orders: 1 },
    });
    expect((await read()).coverage).toMatchObject({ orders: 2, known: 1 });
  });

  it('says so when Shopify refuses the orders, and keeps the rows', async () => {
    pages = [[order('1')]];
    await postSalesService.syncStore('store-a');
    refuse = () => denied;
    expect(await postSalesService.syncStore('store-a')).toMatchObject({ state: 'refused' });
    expect(store).toMatchObject({
      postSalesState: 'refused',
      postSalesError: expect.stringMatching(/did not allow/),
      postSalesSyncedAt: NOW,
    });
    expect(sales()).toHaveLength(1);
  });

  it('hands a rate limit to the queue and goes on where it stopped', async () => {
    pages = [[order('1', { updatedAt: '2026-12-05T00:00:00Z' })], [order('2')]];
    refuse = ({ after }) => (after ? throttled : null);
    await expect(postSalesService.syncStore('store-a')).rejects.toMatchObject({ status: 429 });
    expect(store).toMatchObject({
      postSalesState: 'capped',
      postSalesSyncedAt: new Date('2026-12-05T00:00:00Z'),
    });
    expect(locks.size).toBe(0);

    refuse = () => throttled;
    await postSalesService.syncAll();
    expect(enqueue).toHaveBeenCalledWith('store-a');
  });

  it('keeps rows and state when the login ended', async () => {
    pages = [[order('1')]];
    await postSalesService.syncStore('store-a');
    refuse = () => ({ status: 401, body: '' });
    expect(await postSalesService.syncStore('store-a')).toMatchObject({ state: null });
    expect(store).toMatchObject({
      postSalesState: 'ok',
      postSalesError: expect.stringMatching(/token/),
    });
    expect(sales()).toHaveLength(1);
  });

  it('does not read a store twice at once, nor one of a deleted client', async () => {
    locks.set('social:post-sales:store-a', 'other');
    expect(await postSalesService.syncStore('store-a')).toMatchObject({ ran: false });
    await expect(postSalesService.refresh(A)).rejects.toMatchObject({ status: 409 });
    locks.clear();
    db.socialCustomer.rows[0]!.deletedAt = NOW;
    expect(await postSalesService.syncStore('store-a')).toMatchObject({ ran: false });
    expect(asked).toEqual([]);
  });

  it('refreshes in the request and leaves the rest to the worker', async () => {
    pages = Array.from({ length: 11 }, (_, i) => [order(String(i))]);
    await postSalesService.refresh(A);
    expect(asked).toHaveLength(10);
    expect(enqueue).toHaveBeenCalledWith('store-a');
    await expect(
      postSalesService.refresh({ organizationId: 'org-b', customerId: 'client-a' })
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('codes', () => {
  it('reads old orders again after a code was added, also while a read is running', async () => {
    addPost('p1');
    pages = [[order('1', { discountCodes: ['REEL10'] })]];
    await postSalesService.syncStore('store-a');
    expect((await read()).totals.code.orders).toBe(0);
    const { id } = await postSalesService.addCode(A, { postGroup: 'p1', code: 'REEL10' });
    expect(store.postSalesSyncedAt).toBeNull();

    vi.setSystemTime(NOW.getTime() + 1000);
    await postSalesService.syncStore('store-a');
    expect((await read()).totals.code.orders).toBe(1);
    expect(sales()).toHaveLength(1);
    expect(store.postSalesSyncedAt).not.toBeNull();

    // Same moment as the start of the read: it may have missed the code.
    addCode('LATE', 'p1', { createdAt: new Date(NOW.getTime() + 1000) });
    await postSalesService.syncStore('store-a');
    expect(store.postSalesSyncedAt).toBeNull();

    await postSalesService.removeCode(A, id);
    expect((await read()).totals).toMatchObject({ code: { orders: 0 }, unknown: { orders: 1 } });
  });

  it('only takes published posts and codes of the same client', async () => {
    addPost('draft', { state: 'DRAFT' });
    addPost('theirs', { customerId: 'client-b' });
    for (const postGroup of ['draft', 'theirs', 'nothing']) {
      const wanted = postSalesService.addCode(A, { postGroup, code: 'X1' });
      await expect(wanted).rejects.toMatchObject({ status: 404 });
      const link = postSalesService.createLink(A, { postGroup, kind: 'bio' });
      await expect(link).rejects.toMatchObject({ status: 404 });
    }
    addCode('X1', 'theirs', { customerId: 'client-b' });
    await expect(postSalesService.removeCode(A, 'code-X1-theirs')).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('other clients', () => {
  it('never matches an order to a code or key of another client or organisation', async () => {
    addPost('a');
    addCode('SAME10', 'a');
    addPost('b', { customerId: 'client-b' });
    addCode('SAME10', 'b', { customerId: 'client-b' });
    addLink(KEY, 'b', { customerId: 'client-b' });
    addPost('c', { organizationId: 'org-b', customerId: 'client-c' });
    addCode('SAME10', 'c', { organizationId: 'org-b', customerId: 'client-c' });
    addStore('store-b', { customerId: 'client-b' });
    addStore('store-c', { organizationId: 'org-b', customerId: 'client-c' });
    pages = [[order('1', { discountCodes: ['SAME10'] }), order('2', journey(click))]];
    await postSalesService.syncAll();

    const of = async (organizationId: string, customerId: string) => {
      const { posts, coverage } = await postSalesService.summary(
        organizationId,
        customerId,
        DECEMBER
      );
      return [
        coverage.orders,
        ...posts.map((p) => [p.postGroup, p.code.orders, p.lastClick.orders]),
      ];
    };
    expect(await of('org-a', 'client-a')).toEqual([2, ['a', 1, 0]]);
    expect(await of('org-a', 'client-b')).toEqual([2, ['b', 1, 1]]);
    expect(await of('org-b', 'client-c')).toEqual([2, ['c', 1, 0]]);
    expect(await of('org-b', 'client-a')).toEqual([0]);
  });
});

describe('the summary', () => {
  it('counts every order once and adds up to all of them', async () => {
    addPost('p1');
    addPost('p1', { integrationId: 'li', id: 'x' });
    addPost('quiet');
    addLink(KEY, 'p1');
    addCode('REEL10', 'p1');
    pages = [
      [
        order('1', { ...journey(click), discountCodes: ['REEL10'] }),
        order('2', journey(click)),
        order('3', journey(visit(), click)),
        order('4', journey(visit({ source: 'Instagram' }))),
        order('5', journey(visit({ source: 'Google' }))),
        order('6'),
        order('7', {
          currentTotalPriceSet: { shopMoney: { amount: '30', currencyCode: 'USD' } },
        }),
        // 1 December in India, still November in UTC.
        order('8', { createdAt: '2026-11-30T20:00:00Z' }),
        order('9', { createdAt: '2026-11-30T10:00:00Z' }),
      ],
    ];
    await postSalesService.syncStore('store-a');
    const { totals, coverage, posts, channels } = await read();
    const counts = Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.orders]));
    expect(counts).toEqual({
      ...{ code: 1, last_click: 1, first_click: 1, channel: 1, other: 1, unknown: 3 },
    });
    expect(coverage).toEqual({ orders: 8, known: 5, cancelled: 0 });
    expect(totals.unknown.sales).toEqual([
      { currency: 'INR', amount: 1000 },
      { currency: 'USD', amount: 30 },
    ]);
    expect(channels).toMatchObject([{ channel: 'instagram', orders: 1 }]);
    expect(posts.map((p) => p.postGroup)).toEqual(['p1', 'quiet']);
    expect(posts[0]).toMatchObject({
      clicks: 7,
      total: { orders: 2 },
      earlierClick: { orders: 1 },
      codes: [{ code: 'REEL10' }],
      links: [{ shortUrl: 'https://app.test/l/abcd1234' }],
    });
    // The coupon order belongs to neither channel for sure.
    expect(posts[0]!.channels.map((c) => [c.integrationId, c.own.orders])).toEqual([
      ['fb', 1],
      ['li', 0],
    ]);
    expect(posts[1]).toMatchObject({ clicks: null, total: { orders: 0, sales: [] } });
  });

  it('keeps the orders of a post that was deleted here', async () => {
    addLink(KEY, 'gone');
    pages = [[order('1', journey(click))]];
    await postSalesService.syncStore('store-a');
    expect((await read()).posts).toMatchObject([
      { title: 'Deleted post', publishedAt: null, channels: [], total: { orders: 1 } },
    ]);
  });
});

describe('privacy', () => {
  it('asks for nothing about the customer', () => {
    expect(ORDERS_QUERY).not.toMatch(
      /email|phone|address|firstName|lastName|displayName|customer\s*\{|\bname\b|note|referrer|customAttributes/i
    );
  });

  it('saves and logs neither the order’s id nor where the customer landed', async () => {
    addPost('p1');
    pages = [[order('4711', { ...journey(visit()), name: '#1001' })]];
    await postSalesService.syncStore('store-a');
    db.socialPostSale.upsert = async (args) => {
      throw new Error(`could not save ${JSON.stringify(args)} priya@example.com 4711`);
    };
    await postSalesService.syncStore('store-a');
    const said = [console.error, console.warn].flatMap((fn) => vi.mocked(fn).mock.calls);
    expect(said).toHaveLength(1);
    const kept = JSON.stringify([sales(), store, said]);
    expect(kept).not.toMatch(/4711|1001|priya|landing|asha\.in\/|direct/);
    expect(Object.keys(sales()[0]!).sort()).toEqual(
      [
        ...['id', 'createdAt', 'storeId', 'orderKey', 'organizationId', 'customerId'],
        ...['orderedAt', 'day', 'total', 'currency', 'cancelled', 'match', 'postGroup'],
        ...['integrationId', 'shortLinkId', 'salesCodeId', 'channel', 'journeyKnown', 'firstOrder'],
      ].sort()
    );
  });
});
