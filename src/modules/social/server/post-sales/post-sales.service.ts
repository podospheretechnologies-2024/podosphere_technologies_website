import 'server-only';
import { createHash } from 'node:crypto';
import type { SocialShopifyStore } from '@/generated/prisma/client';
import { randomToken } from '@/shared/lib/crypto';
import { todayIn, zonedDayRange } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { HttpError } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';
import { moneyParts, type MoneyPart } from '../../lib/money-parts';
import {
  SALE_MATCHES,
  type PostLinkKind,
  type PostSalesLink,
  type PostSalesPanel,
  type PostSalesRow,
  type PostSalesState,
  type PostSalesSummary,
  type SaleMatch,
  type SalesSum,
} from '../../types/post-sales';
import { dayToDate, localDay, shiftDay } from '../growth/growth-metrics';
import { enqueuePostSalesSync } from '../growth/growth.queue';
import { postTitle } from '../growth/records.service';
import { refusalOf } from '../growth/shopify-insights';
import { resolveStoreToken } from '../growth/shopify-token';
import { ShopifyApiError } from '../growth/shopify.client';
import { shortUrlFor } from '../short-links/short-link.service';
import { postLinks } from './post-links';
import {
  matchOrder,
  type CodeOfPost,
  type LinkOfPost,
  type MatchContext,
  type MatchResult,
} from './post-sales.match';
import { fetchOrderPage, toOrder, type OrderPage, type SaleOrder } from './post-sales.query';
import { postSalesRepository } from './post-sales.repository';
import type { PostLinkBody } from './post-sales.schema';

const DAY_MS = 24 * 60 * 60 * 1000;
/** read_orders only returns the last 60 days of orders. */
const FIRST_READ_DAYS = 60;
/** Read again every time: Shopify may only know the visit some time after the order. */
const OVERLAP_DAYS = 2;
const MAX_PAGES = 80;
/** In a request, so nobody waits long; the worker reads the rest. */
const MAX_PAGES_NOW = 10;
const REFRESH_LIMIT = 6;
const REFRESH_WINDOW_SECONDS = 15 * 60;
const LOCK_SECONDS = 15 * 60;
const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
const UNREADABLE = 'The orders could not be read just now. They are read again tomorrow morning.';

type Client = { organizationId: string; customerId: string };

interface SyncResult {
  /** False when another read of this store is running, or the store is gone. */
  ran: boolean;
  state: PostSalesState | null;
  error: string | null;
}

export function orderKey(storeId: string, orderId: string): string {
  return createHash('sha256').update(`${storeId}:${orderId}`).digest('hex');
}

/** Published posts of this client by group: when the first channel went out. */
async function publishedAt(client: Client, groups: string[]): Promise<Map<string, Date>> {
  if (groups.length === 0) return new Map();
  const rows = await prisma.socialPost.groupBy({
    by: ['group'],
    where: {
      organizationId: client.organizationId,
      customerId: client.customerId,
      group: { in: groups },
      state: 'PUBLISHED',
      parentPostId: null,
      deletedAt: null,
    },
    _min: { publishDate: true },
  });
  return new Map(
    rows.flatMap((row) => (row._min.publishDate ? [[row.group, row._min.publishDate]] : []))
  );
}

/** Codes and link keys of this one client. */
async function loadContext({ organizationId, customerId }: Client): Promise<MatchContext> {
  const own = { organizationId, customerId };
  const [codeRows, linkRows] = await Promise.all([
    prisma.socialSalesCode.findMany({ where: { ...own, deletedAt: null } }),
    prisma.socialShortLink.findMany({
      where: { ...own, trackKey: { not: null }, postGroup: { not: null } },
      select: { id: true, trackKey: true, postGroup: true, integrationId: true, utmSource: true },
    }),
  ]);
  const dates = await publishedAt(own, [...new Set(codeRows.map((row) => row.postGroup))]);
  const codes = new Map<string, CodeOfPost[]>();
  for (const { id, code, postGroup } of codeRows) {
    const date = dates.get(postGroup);
    if (!date) continue;
    codes.set(code, [...(codes.get(code) ?? []), { id, code, postGroup, publishedAt: date }]);
  }
  const links = new Map<string, LinkOfPost>();
  for (const { id, trackKey, postGroup, integrationId, utmSource } of linkRows) {
    links.set(trackKey!, { id, postGroup: postGroup!, integrationId, provider: utmSource });
  }
  return { codes, links };
}

/** What the read order changes in a row that is already there. */
function changes(match: MatchResult, firstOrder: boolean | null) {
  const { journeyKnown, channel, ...post } = match;
  return {
    // Less than what was known before is no news: Shopify may have stopped telling us.
    ...(post.match === 'unknown' ? {} : post),
    ...(journeyKnown ? { journeyKnown, channel } : {}),
    ...(firstOrder === null ? {} : { firstOrder }),
  };
}

function saveOrder(store: SocialShopifyStore, node: SaleOrder, context: MatchContext) {
  const { amount, currencyCode } = node.currentTotalPriceSet.shopMoney;
  const index = node.customerJourneySummary?.customerOrderIndex ?? null;
  const firstOrder = index === null ? null : index === 1;
  const match = matchOrder(toOrder(node), context);
  const facts = {
    total: (Number.parseFloat(amount) || 0).toFixed(2),
    currency: currencyCode,
    cancelled: Boolean(node.cancelledAt),
  };
  const key = { storeId: store.id, orderKey: orderKey(store.id, node.id) };
  return prisma.socialPostSale.upsert({
    where: { storeId_orderKey: key },
    update: { ...facts, ...changes(match, firstOrder) },
    create: {
      ...key,
      organizationId: store.organizationId,
      customerId: store.customerId,
      orderedAt: new Date(node.createdAt),
      day: dayToDate(localDay(node.createdAt, store.timeZone)),
      ...facts,
      ...match,
      firstOrder,
    },
  });
}

/** Where to start reading. A store that had too many orders goes on where the last read stopped. */
function readFrom(store: SocialShopifyStore, now: Date): Date {
  if (!store.postSalesSyncedAt) return new Date(now.getTime() - FIRST_READ_DAYS * DAY_MS);
  if (store.postSalesState === 'capped') return store.postSalesSyncedAt;
  return new Date(store.postSalesSyncedAt.getTime() - OVERLAP_DAYS * DAY_MS);
}

/** Only on the store that was read: it may have been connected to another shop meanwhile. */
function sameStore({ id, shopDomain }: SocialShopifyStore) {
  return { id, shopDomain };
}

async function saveState(
  store: SocialShopifyStore,
  startedAt: Date,
  data: { postSalesSyncedAt?: Date; postSalesState?: PostSalesState; postSalesError: string | null }
): Promise<void> {
  // A code that was added or removed while we were reading did not count yet.
  const changed = data.postSalesSyncedAt
    ? await prisma.socialSalesCode.count({
        where: {
          customerId: store.customerId,
          OR: [{ createdAt: { gte: startedAt } }, { deletedAt: { gte: startedAt } }],
        },
      })
    : 0;
  await prisma.socialShopifyStore.updateMany({
    where: sameStore(store),
    data: { ...data, ...(changed ? { postSalesSyncedAt: null } : {}) },
  });
}

async function readOrders(store: SocialShopifyStore, maxPages: number): Promise<SyncResult> {
  const startedAt = new Date();
  const since = readFrom(store, startedAt);
  let journey = true;
  let refused: string | null = null;
  let readUpTo: Date | null = null;

  const stop = async (state: PostSalesState, syncedAt?: Date): Promise<SyncResult> => {
    await saveState(store, startedAt, {
      postSalesState: state,
      postSalesError: refused,
      ...(syncedAt ? { postSalesSyncedAt: syncedAt } : {}),
    });
    return { ran: true, state, error: refused };
  };

  try {
    const token = await resolveStoreToken(store);
    const context = await loadContext(store);
    let after: string | null = null;
    for (let page = 0; page < maxPages;) {
      let orders: OrderPage;
      try {
        orders = await fetchOrderPage(store.shopDomain, token, { since, after, journey });
      } catch (error) {
        // Shopify refuses the whole query when one part is not allowed: ask again without the visits.
        refused = refusalOf(error).slice(0, 512);
        if (!journey) return await stop('refused');
        journey = false;
        continue;
      }
      page += 1;
      if (!(await prisma.socialShopifyStore.count({ where: sameStore(store) }))) {
        return { ran: false, state: null, error: null };
      }
      const real = orders.nodes.filter((node) => !node.test);
      await prisma.$transaction(real.map((node) => saveOrder(store, node, context)));
      const last = orders.nodes.at(-1);
      if (last) readUpTo = new Date(last.updatedAt);
      if (!orders.pageInfo.hasNextPage) return await stop(journey ? 'ok' : 'codes_only', startedAt);
      after = orders.pageInfo.endCursor;
    }
    return await stop('capped', readUpTo ?? undefined);
  } catch (error) {
    if (error instanceof ShopifyApiError && error.status === 429) {
      // The next try goes on from here instead of reading the same pages again.
      if (readUpTo) await stop('capped', readUpTo);
      throw error;
    }
    // Other errors may quote what was being saved, so only their kind is written down.
    const known = error instanceof ShopifyApiError;
    const message = known ? error.message.slice(0, 512) : UNREADABLE;
    console.error(
      `[post-sales] store ${store.id}: ${known ? message : error instanceof Error ? error.name : 'unknown error'}`
    );
    await saveState(store, startedAt, { postSalesError: message });
    return { ran: true, state: null, error: message };
  }
}

/** One read per store at a time, whether it is the worker's or somebody's "Refresh". */
async function withStoreLock<T>(storeId: string, work: () => Promise<T>): Promise<T | null> {
  const key = `social:post-sales:${storeId}`;
  const owner = randomToken(12);
  if (!(await redis.set(key, owner, 'EX', LOCK_SECONDS, 'NX'))) return null;
  try {
    return await work();
  } finally {
    if ((await redis.get(key)) === owner) await redis.del(key);
  }
}

// ---------- summary ----------

interface SaleGroup {
  match: SaleMatch;
  postGroup: string | null;
  integrationId: string | null;
  channel: string | null;
  orders: number;
  money: MoneyPart;
}

function sumOf(rows: readonly SaleGroup[]): SalesSum {
  return {
    orders: rows.reduce((sum, row) => sum + row.orders, 0),
    sales: moneyParts(rows.map((row) => row.money)),
  };
}

/** Pins carry the full address, so nobody passes our counter. */
const countsClicks = (link: { kind: string | null; utmSource: string | null }) =>
  !(link.kind === 'post' && link.utmSource === 'pinterest');

async function storeTimeZone({ organizationId, customerId }: Client): Promise<string> {
  const store = await prisma.socialShopifyStore.findFirst({
    where: { organizationId, customerId },
    select: { timeZone: true },
  });
  return store?.timeZone ?? DEFAULT_TIME_ZONE;
}

async function loadPosts(client: Client, groups: string[], from: string, to: string) {
  return prisma.socialPost.findMany({
    where: {
      ...client,
      state: 'PUBLISHED',
      parentPostId: null,
      deletedAt: null,
      OR: [
        { publishDate: zonedDayRange(from, to, await storeTimeZone(client)) },
        { group: { in: groups } },
      ],
    },
    orderBy: { publishDate: 'desc' },
    select: {
      group: true,
      title: true,
      content: true,
      publishDate: true,
      integrationId: true,
      releaseUrl: true,
      integration: { select: { name: true, providerIdentifier: true } },
    },
  });
}

/**
 * Which posts brought how many orders between two store days (YYYY-MM-DD, both included). Reads the
 * database only; `sync` keeps it up to date.
 */
async function summary(
  organizationId: string,
  customerId: string,
  { from, to }: { from: string; to: string }
): Promise<PostSalesSummary> {
  const client = { organizationId, customerId };
  const rows = await prisma.socialPostSale.groupBy({
    by: ['match', 'postGroup', 'integrationId', 'channel', 'currency', 'journeyKnown', 'cancelled'],
    where: { ...client, day: { gte: dayToDate(from), lte: dayToDate(to) } },
    _count: { _all: true },
    _sum: { total: true },
  });
  const counted = rows.filter((row) => !row.cancelled);
  const countOf = (list: typeof rows) => list.reduce((sum, row) => sum + row._count._all, 0);
  const sales: SaleGroup[] = counted.map((row) => ({
    match: row.match as SaleMatch,
    postGroup: row.postGroup,
    integrationId: row.integrationId,
    channel: row.channel,
    orders: row._count._all,
    money: { currency: row.currency, amount: row._sum.total?.toNumber() ?? 0 },
  }));

  const withOrders = [...new Set(sales.flatMap((row) => row.postGroup ?? []))];
  const posts = await loadPosts(client, withOrders, from, to);
  const groups = [...new Set([...posts.map((post) => post.group), ...withOrders])];
  const [codes, links] = await Promise.all([
    prisma.socialSalesCode.findMany({
      where: { ...client, postGroup: { in: groups }, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.socialShortLink.findMany({
      where: { ...client, postGroup: { in: groups }, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  const toRow = (postGroup: string): PostSalesRow => {
    const own = posts.filter((post) => post.group === postGroup);
    const ofPost = sales.filter((row) => row.postGroup === postGroup);
    const by = (match: SaleMatch) => ofPost.filter((row) => row.match === match);
    const code = by('code');
    const lastClick = by('last_click');
    const ownLinks = links.filter((link) => link.postGroup === postGroup);
    const clickLinks = ownLinks.filter(countsClicks);
    // The earliest channel is when the post went out.
    const first = own.at(-1);
    return {
      postGroup,
      title: first ? postTitle(first) : 'Deleted post',
      publishedAt: first?.publishDate.toISOString() ?? null,
      channels: own.map(({ integrationId, integration, releaseUrl }) => ({
        integrationId,
        name: integration.name,
        provider: integration.providerIdentifier,
        url: releaseUrl,
        own: sumOf(
          own.length === 1
            ? [...code, ...lastClick]
            : lastClick.filter((row) => row.integrationId === integrationId)
        ),
      })),
      clicks: clickLinks.length ? clickLinks.reduce((sum, link) => sum + link.clicks, 0) : null,
      total: sumOf([...code, ...lastClick]),
      code: sumOf(code),
      lastClick: sumOf(lastClick),
      earlierClick: sumOf(by('first_click')),
      codes: codes
        .filter((row) => row.postGroup === postGroup)
        .map(({ id, code: text }) => ({ id, code: text })),
      links: ownLinks.map(toLink),
    };
  };

  const amount = ({ sales: parts }: SalesSum) => parts.reduce((sum, part) => sum + part.amount, 0);
  const fromChannel = sales.filter((row) => row.match === 'channel');
  return {
    from,
    to,
    coverage: {
      orders: countOf(counted),
      known: countOf(counted.filter((row) => row.journeyKnown)),
      cancelled: countOf(rows.filter((row) => row.cancelled)),
    },
    totals: Object.fromEntries(
      SALE_MATCHES.map((match) => [match, sumOf(sales.filter((row) => row.match === match))])
    ) as Record<SaleMatch, SalesSum>,
    channels: [...new Set(fromChannel.flatMap((row) => row.channel ?? []))]
      .map((channel) => ({
        channel,
        ...sumOf(fromChannel.filter((row) => row.channel === channel)),
      }))
      .sort((a, b) => b.orders - a.orders),
    posts: groups
      .map(toRow)
      .sort(
        (a, b) =>
          b.total.orders - a.total.orders ||
          amount(b.total) - amount(a.total) ||
          b.earlierClick.orders - a.earlierClick.orders ||
          (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '')
      ),
  };
}

function toLink(link: {
  id: string;
  integrationId: string | null;
  kind: string | null;
  code: string;
  targetUrl: string;
  clicks: number;
}): PostSalesLink {
  return {
    id: link.id,
    integrationId: link.integrationId,
    kind: (link.kind ?? 'post') as PostLinkKind,
    shortUrl: shortUrlFor(link.code),
    targetUrl: link.targetUrl,
    clicks: link.clicks,
  };
}

const ownStore = ({ organizationId, customerId }: Client) =>
  prisma.socialShopifyStore.findFirst({ where: { organizationId, customerId } });

export const postSalesService = {
  summary,

  /**
   * Matches the orders that changed since the last read. A rate limit is thrown, so the queue tries
   * again; any other problem is saved for the screen and what was known stays.
   */
  async syncStore(storeId: string, { maxPages = MAX_PAGES } = {}): Promise<SyncResult> {
    const result = await withStoreLock(storeId, async () => {
      const store = await prisma.socialShopifyStore.findUnique({ where: { id: storeId } });
      if (!store) return null;
      const client = await prisma.socialCustomer.count({
        where: { id: store.customerId, organizationId: store.organizationId, deletedAt: null },
      });
      return client ? readOrders(store, maxPages) : null;
    });
    return result ?? { ran: false, state: null, error: null };
  },

  /** Every connected store, one after another (worker). */
  async syncAll(): Promise<void> {
    const stores = await prisma.socialShopifyStore.findMany({ select: { id: true } });
    for (const { id } of stores) {
      try {
        await this.syncStore(id);
      } catch (error) {
        // Rate limit of one store: it gets its own job with retries, the others still run now.
        const reason = error instanceof ShopifyApiError ? error.message : 'error';
        console.warn(`[post-sales] store ${id} is tried again: ${reason}`);
        await enqueuePostSalesSync(id);
      }
    }
  },

  /** "Refresh": reads what fits in a request and leaves the rest to the worker. */
  async refresh(client: Client): Promise<void> {
    const store = await ownStore(client);
    if (!store) throw new HttpError(400, 'Connect the Shopify store first.');
    await assertRateLimitOf(
      `post-sales-refresh:${store.id}`,
      REFRESH_LIMIT,
      REFRESH_WINDOW_SECONDS,
      'The orders were just read several times. Try again in a few minutes.'
    );
    let result: SyncResult;
    try {
      result = await this.syncStore(store.id, { maxPages: MAX_PAGES_NOW });
    } catch (error) {
      if (!(error instanceof ShopifyApiError)) throw error;
      const after = await ownStore(client);
      // Nothing was read before Shopify said stop.
      if (after?.postSalesState !== 'capped') throw new HttpError(429, error.message);
      result = { ran: true, state: 'capped', error: null };
    }
    if (!result.ran) {
      throw new HttpError(409, 'The orders are being read right now. Look again in a minute.');
    }
    if (result.state === 'capped') await enqueuePostSalesSync(store.id);
    // A refusal is a state of its own on the screen; this is a read that did not work.
    if (!result.state && result.error) throw new HttpError(502, result.error);
  },

  /** Everything the "Sales from posts" panel shows, for the last `days` days of the store. */
  async panel(
    client: Client,
    days: number
  ): Promise<Omit<PostSalesPanel, 'canEdit' | 'canApprove'>> {
    const store = await ownStore(client);
    if (!store) {
      return {
        store: { connected: false, name: null, url: null, linkTracking: false },
        sync: { syncedAt: null, state: null, error: null },
        summary: null,
      };
    }
    const to = todayIn(store.timeZone);
    const from = shiftDay(to, -(days - 1));
    return {
      store: {
        connected: true,
        name: store.shopName,
        url: store.primaryUrl ?? `https://${store.shopDomain}`,
        linkTracking: store.postLinkTracking,
      },
      sync: {
        syncedAt: store.postSalesSyncedAt?.toISOString() ?? null,
        state: (store.postSalesState as PostSalesState | null) ?? null,
        error: store.postSalesError,
      },
      summary: await summary(client.organizationId, client.customerId, { from, to }),
    };
  },

  async setLinkTracking({ organizationId, customerId }: Client, on: boolean): Promise<void> {
    const { count } = await prisma.socialShopifyStore.updateMany({
      where: { organizationId, customerId },
      data: { postLinkTracking: on },
    });
    if (count === 0) throw new HttpError(400, 'Connect the Shopify store first.');
  },

  /** A link of a published post for the bio or a message. */
  async createLink(client: Client, body: PostLinkBody): Promise<PostSalesLink> {
    const post = await prisma.socialPost.findFirst({
      where: {
        organizationId: client.organizationId,
        customerId: client.customerId,
        group: body.postGroup,
        ...(body.integrationId ? { integrationId: body.integrationId } : {}),
        state: 'PUBLISHED',
        parentPostId: null,
        deletedAt: null,
      },
      orderBy: { publishDate: 'asc' },
      select: {
        id: true,
        organizationId: true,
        group: true,
        integrationId: true,
        integration: { select: { providerIdentifier: true } },
        customer: { select: { name: true } },
      },
    });
    if (!post) throw new HttpError(404, 'This post was not found.');
    const owned = { ...post, customerId: client.customerId };
    return toLink(await postLinks.create(owned, body.kind, body.targetUrl));
  },

  /** Orders with this code count for the post. The old orders are read again on the next refresh. */
  async addCode(
    { organizationId, customerId }: Client,
    { postGroup, code }: { postGroup: string; code: string }
  ): Promise<{ id: string; code: string }> {
    const client = { organizationId, customerId };
    if (!(await publishedAt(client, [postGroup])).has(postGroup)) {
      throw new HttpError(404, 'This post was not found.');
    }
    const [row] = await prisma.$transaction([
      prisma.socialSalesCode.upsert({
        where: { customerId_code_postGroup: { customerId, code, postGroup } },
        update: { code, deletedAt: null, createdAt: new Date() },
        create: { ...client, code, postGroup },
      }),
      prisma.socialShopifyStore.updateMany({ where: client, data: { postSalesSyncedAt: null } }),
    ]);
    return { id: row.id, code: row.code };
  },

  async removeCode({ organizationId, customerId }: Client, id: string): Promise<void> {
    const client = { organizationId, customerId };
    const row = await prisma.socialSalesCode.findFirst({
      where: { id, ...client, deletedAt: null },
      select: { id: true },
    });
    if (!row) throw new HttpError(404, 'This code was not found.');
    await postSalesRepository.removeCode(row.id, client);
  },
};
