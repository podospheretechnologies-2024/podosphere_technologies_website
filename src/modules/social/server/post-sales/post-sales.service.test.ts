import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://app.test', SHOPIFY_API_VERSION: '2026-07' }),
}));
const { db, fetchPublicUrl, locks, lockCalls, enqueue } = vi.hoisted(() => ({
  db: {} as Record<string, ReturnType<typeof fakeTable>>,
  fetchPublicUrl: vi.fn(),
  locks: new Map<string, string>(),
  lockCalls: [] as string[],
  enqueue: vi.fn(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: Object.assign(db, { $transaction: (steps: Promise<unknown>[]) => Promise.all(steps) }),
}));
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    set: async (key: string, value: string, _ex: string, seconds: number) =>
      locks.has(key) ? null : (locks.set(key, value), lockCalls.push(`${seconds}s`), 'OK'),
    // The rate limit of "Refresh" and the scripts of the store lock.
    eval: async (script: string, _keys: number, key: string, owner: unknown) => {
      if (!key.startsWith('social:post-sales:')) return 1;
      if (locks.get(key) !== owner) return 0;
      if (script.includes('del')) locks.delete(key);
      else lockCalls.push('renewed');
      return 1;
    },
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

/** Changed since the last read. */
const later = { updatedAt: '2026-12-28T05:00:00Z' };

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
    ...{ postSalesSyncedAt: null, postSalesBackfillFrom: null },
    ...{ postSalesState: null, postSalesError: null },
    ...extra,
  };
  db.socialShopifyStore.rows.push(store);
  return store;
};
const sales = () => db.socialPostSale.rows;
/** The ranges that were asked for, without the dates' clock. */
const ranges = () =>
  asked.map((a) =>
    String(a.variables.query)
      .match(/\d{4}-\d\d-\d\d/g)!
      .join('..')
  );
/** Lets the waiting for Shopify pass at once. */
const settled = async <T>(work: Promise<T>): Promise<T> => {
  const done = work.then(
    (value) => ({ value }),
    (error: unknown) => ({ error })
  );
  await vi.runAllTimersAsync();
  const result = await done;
  if ('error' in result) throw result.error;
  return result.value;
};
const syncStore = () => settled(postSalesService.syncStore('store-a'));
const read = () => postSalesService.summary('org-a', 'client-a', DECEMBER);

let store: ReturnType<typeof addStore>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const table of [
    ...['socialPostSale', 'socialPost', 'socialSalesCode', 'socialShortLink'],
    ...['socialCreatorCode', 'socialCreatorCollab'],
  ]) {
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
  lockCalls.length = 0;
  enqueue.mockReset();
  fetchPublicUrl.mockReset().mockImplementation(async (_url: string, init: { body: string }) => {
    const request = JSON.parse(init.body) as (typeof asked)[number];
    asked.push(request);
    const no = refuse(request.variables);
    if (no) return { response: new Response(JSON.stringify(no.body), { status: no.status }) };
    const page = Number(request.variables.after ?? 0);
    const [since, before = '9999'] = [
      ...String(request.variables.query).matchAll(/'([^']+)'/g),
    ].map(([, date]) => date!);
    const inRange = pages
      .map((nodes) =>
        nodes.filter((n) => since! <= String(n.updatedAt) && String(n.updatedAt) < before)
      )
      .filter((nodes) => nodes.length > 0);
    const orders = {
      pageInfo: { hasNextPage: page + 1 < inRange.length, endCursor: String(page + 1) },
      nodes: inRange[page] ?? [],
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
  it('reads the newest first, then 60 days, and later only what changed', async () => {
    pages = [[order('1')], [order('2')], [order('3', { updatedAt: '2026-12-27T10:00:00Z' })]];
    expect(await syncStore()).toMatchObject({ ran: true, state: 'ok', unfinished: false });
    expect(asked.map((a) => a.variables.query)).toEqual([
      "updated_at:>='2026-12-24T06:00:00.000Z'",
      ...Array(2).fill(
        "updated_at:>='2026-10-29T06:00:00.000Z' AND updated_at:<'2026-12-24T06:00:00.000Z'"
      ),
    ]);
    expect(asked.map((a) => a.variables.after)).toEqual([null, null, '1']);
    expect(sales()).toHaveLength(3);
    expect(store).toMatchObject({ postSalesSyncedAt: NOW, postSalesBackfillFrom: null });

    asked = [];
    await syncStore();
    expect(ranges()).toEqual(['2026-12-26']);
    expect(sales()).toHaveLength(3);
  });

  it('follows a refund and a cancelled order without counting twice', async () => {
    addPost('p1');
    addLink(KEY, 'p1');
    pages = [[order('1', journey(click)), order('2', journey(click))]];
    await syncStore();
    expect((await read()).posts[0]!.total).toEqual({
      orders: 2,
      sales: [{ currency: 'INR', amount: 1000 }],
    });

    pages = [
      [
        order('1', { ...journey(click), ...paid('120.50'), ...later }),
        order('2', { ...journey(click), cancelledAt: '2026-12-21T00:00:00Z', ...later }),
      ],
    ];
    await syncStore();
    const after = await read();
    expect(after.posts[0]!.total).toEqual({
      orders: 1,
      sales: [{ currency: 'INR', amount: 120.5 }],
    });
    expect(after.coverage).toEqual({ orders: 1, known: 1, cancelled: 1 });
  });

  it('still counts an order that was returned in full, with nothing left of its amount', async () => {
    addPost('p1');
    addLink(KEY, 'p1');
    pages = [[order('1', { ...journey(click), ...paid('0.00') })]];
    await syncStore();
    expect((await read()).posts[0]!.total).toEqual({
      orders: 1,
      sales: [{ currency: 'INR', amount: 0 }],
    });
  });

  it('leaves out test orders', async () => {
    pages = [[order('1', { test: true })]];
    await syncStore();
    expect(sales()).toEqual([]);
  });

  it('shows the newest orders at once and goes on with the older ones where it stopped', async () => {
    pages = Array.from({ length: 82 }, (_, i) => [
      order(String(i), {
        updatedAt: new Date(Date.parse('2026-11-01T00:00:00Z') + i * 60_000).toISOString(),
      }),
    ]);
    pages.push([order('newest', { updatedAt: '2026-12-28T01:00:00Z' })]);
    expect(await syncStore()).toMatchObject({ state: 'ok', unfinished: true });
    expect(asked).toHaveLength(80);
    expect(sales()).toHaveLength(80);
    // The newest is among them: it was read first.
    expect(asked[0]!.variables.query).toBe("updated_at:>='2026-12-24T06:00:00.000Z'");
    expect(store).toMatchObject({
      postSalesSyncedAt: NOW,
      postSalesBackfillFrom: new Date('2026-11-01T01:18:00Z'),
    });

    asked = [];
    expect(await syncStore()).toMatchObject({ state: 'ok', unfinished: false });
    expect(ranges()).toEqual(['2026-12-26', ...Array(4).fill('2026-11-01..2026-12-26')]);
    expect(sales()).toHaveLength(83);
    expect(store.postSalesBackfillFrom).toBeNull();
  });

  it('goes on where it stopped when even the newest are too many', async () => {
    pages = Array.from({ length: 12 }, (_, i) => [
      order(String(i), { updatedAt: `2026-12-27T00:${10 + i}:00.000Z` }),
    ]);
    await settled(postSalesService.refresh(A));
    expect(store).toMatchObject({
      postSalesState: 'capped',
      postSalesSyncedAt: new Date('2026-12-27T00:19:00Z'),
      postSalesBackfillFrom: new Date('2026-10-29T06:00:00Z'),
    });
    expect(enqueue).toHaveBeenCalledWith('store-a');
    await syncStore();
    expect(asked[10]!.variables.query).toBe("updated_at:>='2026-12-27T00:19:00.000Z'");
    expect(sales()).toHaveLength(12);
    expect(store).toMatchObject({ postSalesState: 'ok', postSalesBackfillFrom: null });
  });

  it('catches up after a long time without a read, the newest first', async () => {
    store.postSalesSyncedAt = new Date('2026-12-10T00:00:00Z') as never;
    store.postSalesState = 'ok' as never;
    await syncStore();
    expect(ranges()).toEqual(['2026-12-24', '2026-12-08..2026-12-24']);
  });

  it('asks for codes only when Shopify refuses the visits, and keeps what it knew', async () => {
    addPost('p1');
    addLink(KEY, 'p1');
    addCode('REEL10', 'p1');
    pages = [[order('1', journey(click))]];
    await syncStore();

    refuse = ({ journey: wanted }) => (wanted ? denied : null);
    pages = [
      [
        order('1', { ...paid('400'), ...later }),
        order('2', { discountCodes: ['reel10'], ...later }),
      ],
    ];
    expect(await syncStore()).toMatchObject({ state: 'codes_only' });
    expect(asked.at(-1)!.variables.journey).toBe(false);
    expect((await read()).posts[0]).toMatchObject({
      lastClick: { orders: 1, sales: [{ amount: 400 }] },
      code: { orders: 1 },
    });
    expect((await read()).coverage).toMatchObject({ orders: 2, known: 1 });
  });

  it('says so when Shopify refuses the orders, and keeps the rows', async () => {
    pages = [[order('1')]];
    await syncStore();
    refuse = () => denied;
    expect(await syncStore()).toMatchObject({ state: 'refused' });
    expect(store).toMatchObject({
      postSalesState: 'refused',
      postSalesError: expect.stringMatching(/did not allow/),
      postSalesSyncedAt: NOW,
    });
    expect(sales()).toHaveLength(1);
  });

  it('waits when Shopify says it is too fast, and goes on', async () => {
    let busy = 5;
    refuse = () => (busy-- > 0 ? throttled : null);
    pages = [[order('1')]];
    expect(await syncStore()).toMatchObject({ state: 'ok', unfinished: false });
    expect(sales()).toHaveLength(1);
    expect(asked).toHaveLength(5 + 2);
  });

  it('hands a lasting rate limit to the queue and goes on where it stopped', async () => {
    pages = [
      [order('1', { updatedAt: '2026-12-05T00:00:00.000Z' })],
      [order('2', { updatedAt: '2026-12-06T00:00:00.000Z' })],
    ];
    refuse = ({ after }) => (after ? throttled : null);
    await expect(syncStore()).rejects.toMatchObject({ status: 429 });
    // The newest, the first page of the older ones, and the second one with all its waits.
    expect(asked).toHaveLength(2 + 81);
    expect(store).toMatchObject({
      postSalesState: 'ok',
      postSalesSyncedAt: NOW,
      postSalesBackfillFrom: new Date('2026-12-05T00:00:00Z'),
    });
    expect(locks.size).toBe(0);

    refuse = () => throttled;
    await settled(postSalesService.syncAll());
    expect(enqueue).toHaveBeenCalledWith('store-a');
    asked = [];
    await expect(settled(postSalesService.refresh(A))).rejects.toMatchObject({ status: 429 });
    expect(asked).toHaveLength(4);
  });

  it('holds the store only for a short time and renews that while it reads', async () => {
    let busy = 6;
    refuse = () => (busy-- > 0 ? throttled : null);
    await syncStore();
    expect(lockCalls).toEqual(['30s', 'renewed', 'renewed']);
    expect(locks.size).toBe(0);
  });

  it('keeps rows and state when the login ended', async () => {
    pages = [[order('1')]];
    await syncStore();
    refuse = () => ({ status: 401, body: '' });
    expect(await syncStore()).toMatchObject({ state: null });
    expect(store).toMatchObject({
      postSalesState: 'ok',
      postSalesError: expect.stringMatching(/token/),
    });
    expect(sales()).toHaveLength(1);
  });

  it('does not read a store twice at once, nor one of a deleted client', async () => {
    locks.set('social:post-sales:store-a', 'other');
    expect(await syncStore()).toMatchObject({ ran: false });
    await expect(settled(postSalesService.refresh(A))).rejects.toMatchObject({ status: 409 });
    locks.clear();
    db.socialCustomer.rows[0]!.deletedAt = NOW;
    expect(await syncStore()).toMatchObject({ ran: false });
    expect(asked).toEqual([]);
  });

  it('refreshes in the request and leaves the rest to the worker', async () => {
    pages = Array.from({ length: 11 }, (_, i) => [order(String(i))]);
    await settled(postSalesService.refresh(A));
    expect(asked).toHaveLength(10);
    expect(enqueue).toHaveBeenCalledWith('store-a');
    await expect(
      postSalesService.refresh({ organizationId: 'org-b', customerId: 'client-a' })
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('codes', () => {
  it('reads the orders since the post again after a code was added or removed', async () => {
    addPost('p1');
    pages = [[order('1', { discountCodes: ['REEL10'] })]];
    await syncStore();
    expect((await read()).totals.code.orders).toBe(0);
    const { id } = await postSalesService.addCode(A, { postGroup: 'p1', code: 'REEL10' });
    expect(store).toMatchObject({
      postSalesSyncedAt: NOW,
      postSalesBackfillFrom: new Date('2026-12-10T10:00:00Z'),
    });

    vi.setSystemTime(NOW.getTime() + 1000);
    asked = [];
    await syncStore();
    expect(ranges()).toEqual(['2026-12-26', '2026-12-10..2026-12-26']);
    expect((await read()).totals.code.orders).toBe(1);
    expect(sales()).toHaveLength(1);
    expect(store.postSalesBackfillFrom).toBeNull();

    await postSalesService.removeCode(A, id);
    expect((await read()).totals).toMatchObject({ code: { orders: 0 }, unknown: { orders: 1 } });
    expect(store.postSalesBackfillFrom).toEqual(new Date('2026-12-10T10:00:00Z'));
  });

  it('goes back at most 60 days, and never less far than was asked before', async () => {
    addPost('old', { publishDate: new Date('2026-08-01T00:00:00Z') });
    addPost('new', { publishDate: new Date('2026-12-20T00:00:00Z') });
    await syncStore();
    await postSalesService.addCode(A, { postGroup: 'new', code: 'NEW1' });
    expect(store.postSalesBackfillFrom).toEqual(new Date('2026-12-20T00:00:00Z'));
    await postSalesService.addCode(A, { postGroup: 'old', code: 'OLD1' });
    await postSalesService.addCode(A, { postGroup: 'new', code: 'NEW2' });
    expect(store.postSalesBackfillFrom).toEqual(new Date('2026-10-29T06:00:00Z'));
  });

  /** Runs `work` while the first page with orders is on its way. */
  const whileReading = (work: () => Promise<unknown>) => {
    const answer = fetchPublicUrl.getMockImplementation()!;
    let isDone = false;
    fetchPublicUrl.mockImplementation(async (...args: [string, { body: string }]) => {
      const result = await answer(...args);
      if (!isDone && args[1].body.includes('updated_at:<')) {
        isDone = true;
        await work();
      }
      return result;
    });
  };

  it('reads again for a code that was added while a read was running', async () => {
    addPost('p1');
    pages = [[order('1', { discountCodes: ['LATE'] })]];
    whileReading(() => postSalesService.addCode(A, { postGroup: 'p1', code: 'LATE' }));
    await syncStore();
    expect((await read()).totals.code.orders).toBe(0);
    expect(store.postSalesBackfillFrom).toEqual(new Date('2026-12-10T10:00:00Z'));
    vi.setSystemTime(NOW.getTime() + 1000);
    await syncStore();
    expect((await read()).totals.code.orders).toBe(1);
  });

  it('never saves a match of a code that was removed while a read was running', async () => {
    addPost('p1');
    addCode('GONE', 'p1');
    addCode('STAYS', 'p1');
    pages = [[order('1', { discountCodes: ['GONE'] }), order('2', { discountCodes: ['STAYS'] })]];
    whileReading(() => postSalesService.removeCode(A, 'code-GONE-p1'));
    await syncStore();
    expect(sales()).toMatchObject([
      { match: 'unknown', salesCodeId: null, postGroup: null },
      { match: 'code', salesCodeId: 'code-STAYS-p1', postGroup: 'p1' },
    ]);

    // Also one that an earlier version left behind.
    Object.assign(sales()[0]!, { match: 'code', salesCodeId: 'code-GONE-p1', postGroup: 'p1' });
    await syncStore();
    expect(sales()[0]).toMatchObject({ match: 'unknown', salesCodeId: null, postGroup: null });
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
    await settled(postSalesService.syncAll());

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
    await syncStore();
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
    await syncStore();
    expect((await read()).posts).toMatchObject([
      { title: 'Deleted post', publishedAt: null, channels: [], total: { orders: 1 } },
    ]);
  });
});

describe('the panel', () => {
  it('shows a sample of the short links and what is still to be read', async () => {
    store.postSalesBackfillFrom = NOW as never;
    expect(await postSalesService.panel(A, 30)).toMatchObject({
      store: { sampleLink: 'https://app.test/l/Ab3dE6gh' },
      sync: { unreadSince: NOW.toISOString(), syncedAt: null },
    });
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
    await syncStore();
    pages[0]![0]!.updatedAt = later.updatedAt;
    db.socialPostSale.upsert = async (args) => {
      throw new Error(`could not save ${JSON.stringify(args)} priya@example.com 4711`);
    };
    await syncStore();
    const said = [console.error, console.warn].flatMap((fn) => vi.mocked(fn).mock.calls);
    expect(said).toHaveLength(1);
    const kept = JSON.stringify([sales(), store, said]);
    expect(kept).not.toMatch(/4711|1001|priya|landing|asha\.in\/|direct/);
    expect(Object.keys(sales()[0]!).sort()).toEqual(
      [
        ...['id', 'createdAt', 'storeId', 'orderKey', 'organizationId', 'customerId'],
        ...['orderedAt', 'day', 'total', 'currency', 'cancelled', 'match', 'postGroup'],
        ...['integrationId', 'shortLinkId', 'salesCodeId', 'channel', 'journeyKnown', 'firstOrder'],
        ...['creatorCollabId', 'creatorMatch', 'creatorCodeId'],
      ].sort()
    );
  });
});
