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
import { matchCreator, type CreatorContext } from '../creators/creator-match';
import { creatorSalesRepository, NO_CREATOR } from '../creators/creator-sales.repository';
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
import {
  fetchOrderPage,
  ORDER_HISTORY_DAYS,
  toOrder,
  type OrderPage,
  type OrderRange,
  type SaleOrder,
} from './post-sales.query';
import { postSalesRepository } from './post-sales.repository';
import type { PostLinkBody } from './post-sales.schema';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Read again every time: Shopify may only know the visit some time after the order. */
const OVERLAP_DAYS = 2;
/** The newest orders, read before anything older. More than the overlap and a day in between. */
const RECENT_DAYS = 4;

/** Pages one run reads, and how often it waits when Shopify says "too fast". */
interface RunLimits {
  pagesLeft: number;
  waitsLeft: number;
}
const IN_WORKER: RunLimits = { pagesLeft: 80, waitsLeft: 80 };
/** In a request, so nobody waits long; the worker reads the rest. */
const IN_REQUEST: RunLimits = { pagesLeft: 10, waitsLeft: 3 };
const RATE_LIMIT_WAIT_MS = 4000;

const REFRESH_LIMIT = 6;
const REFRESH_WINDOW_SECONDS = 15 * 60;
/** Short and renewed while a read runs, so a worker that was stopped does not block the next one. */
const LOCK_SECONDS = 30;
const LOCK_RENEW_MS = 10_000;
const IF_MINE = `if redis.call('get', KEYS[1]) == ARGV[1] then`;
const EXTEND_LOCK = `${IF_MINE} return redis.call('expire', KEYS[1], ARGV[2]) end return 0`;
const RELEASE_LOCK = `${IF_MINE} return redis.call('del', KEYS[1]) end return 0`;
const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
/** As long as a real one; it leads nowhere. */
const SAMPLE_CODE = 'Ab3dE6gh';
const UNREADABLE = 'The orders could not be read just now. They are read again tomorrow morning.';

type Client = { organizationId: string; customerId: string };

interface SyncResult {
  /** False when another read of this store is running, or the store is gone. */
  ran: boolean;
  state: PostSalesState | null;
  error: string | null;
  /** There are orders left for the next read. */
  unfinished: boolean;
  /** Shopify's rate limit, when it ended this read. */
  limit: ShopifyApiError | null;
}

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);
const earliest = (a: Date, b: Date) => (a < b ? a : b);
const latest = (a: Date, b: Date) => (a > b ? a : b);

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

function saveOrder({ store, context, creators }: Run, node: SaleOrder) {
  const { amount, currencyCode } = node.currentTotalPriceSet.shopMoney;
  const index = node.customerJourneySummary?.customerOrderIndex ?? null;
  const firstOrder = index === null ? null : index === 1;
  const match = matchOrder(toOrder(node), context);
  // Nothing found is no news either: the order keeps the creator it had until the code goes.
  const creator = matchCreator(toOrder(node), creators);
  const facts = {
    total: (Number.parseFloat(amount) || 0).toFixed(2),
    currency: currencyCode,
    cancelled: Boolean(node.cancelledAt),
  };
  const key = { storeId: store.id, orderKey: orderKey(store.id, node.id) };
  return prisma.socialPostSale.upsert({
    where: { storeId_orderKey: key },
    update: { ...facts, ...changes(match, firstOrder), ...creator },
    create: {
      ...key,
      organizationId: store.organizationId,
      customerId: store.customerId,
      orderedAt: new Date(node.createdAt),
      day: dayToDate(localDay(node.createdAt, store.timeZone)),
      ...facts,
      ...match,
      firstOrder,
      ...(creator ?? NO_CREATOR),
    },
  });
}

/**
 * What a read of this store has to cover. The newest orders always come first, so a store with many
 * orders shows its latest ones at once; what is older is read after them and may take several reads.
 */
function rangesOf(store: SocialShopifyStore, now: Date): { recent: Date; older: Date | null } {
  const { postSalesSyncedAt: syncedAt, postSalesState, postSalesBackfillFrom } = store;
  const known =
    syncedAt && postSalesState !== 'capped'
      ? new Date(syncedAt.getTime() - OVERLAP_DAYS * DAY_MS)
      : (syncedAt ?? daysBefore(now, ORDER_HISTORY_DAYS));
  const recent = latest(known, daysBefore(now, RECENT_DAYS));
  const older = earliest(known, postSalesBackfillFrom ?? known);
  return {
    recent,
    older: older < recent ? latest(older, daysBefore(now, ORDER_HISTORY_DAYS)) : null,
  };
}

/** Only on the store that was read: it may have been connected to another shop meanwhile. */
function sameStore({ id, shopDomain }: SocialShopifyStore) {
  return { id, shopDomain };
}

/** The first moment a code of these posts can have counted for. */
async function firstOrderOf(client: Client, groups: string[]): Promise<Date> {
  const earliestRead = daysBefore(new Date(), ORDER_HISTORY_DAYS);
  const dates = await publishedAt(client, groups);
  if (groups.some((group) => !dates.has(group))) return earliestRead;
  return latest(earliestRead, [...dates.values()].reduce(earliest));
}

/** One read of a store: what it may still do, and what it found out on the way. */
interface Run {
  store: SocialShopifyStore;
  startedAt: Date;
  token: string;
  context: MatchContext;
  creators: CreatorContext;
  pagesLeft: number;
  waitsLeft: number;
  /** False once Shopify refused to tell where customers came from. */
  journey: boolean;
  refused: string | null;
  /** Shopify's rate limit, when the run ended because of it. */
  limit: ShopifyApiError | null;
}

type RangeEnd = 'done' | 'unfinished' | 'refused' | 'gone';

const isRateLimit = (error: unknown): error is ShopifyApiError =>
  error instanceof ShopifyApiError && error.status === 429;

/** Reads and saves the orders of a range, page by page, as far as this run may go. */
async function readRange(
  run: Run,
  range: OrderRange
): Promise<{ end: RangeEnd; readUpTo: Date | null }> {
  const { store } = run;
  let after: string | null = null;
  let readUpTo: Date | null = null;
  while (run.pagesLeft > 0) {
    let page: OrderPage;
    try {
      const { journey } = run;
      page = await fetchOrderPage(store.shopDomain, run.token, { ...range, after, journey });
    } catch (error) {
      if (isRateLimit(error)) {
        if (run.waitsLeft === 0) {
          run.limit = error;
          break;
        }
        run.waitsLeft -= 1;
        await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_WAIT_MS));
        continue;
      }
      // Shopify refuses the whole query when one part is not allowed: ask again without the visits.
      run.refused = refusalOf(error).slice(0, 512);
      if (!run.journey) return { end: 'refused', readUpTo };
      run.journey = false;
      continue;
    }
    run.pagesLeft -= 1;
    if (!(await prisma.socialShopifyStore.count({ where: sameStore(store) }))) {
      return { end: 'gone', readUpTo };
    }
    const real = page.nodes.filter((node) => !node.test);
    if (real.length) {
      await prisma.$transaction(real.map((node) => saveOrder(run, node)));
      const keys = real.map((node) => orderKey(store.id, node.id));
      await postSalesRepository.releaseRemovedCodes(store, keys);
      await creatorSalesRepository.releaseGone(store, keys, run.creators);
    }
    const last = page.nodes.at(-1);
    if (last) readUpTo = new Date(last.updatedAt);
    if (!page.pageInfo.hasNextPage) return { end: 'done', readUpTo };
    after = page.pageInfo.endCursor;
  }
  return { end: 'unfinished', readUpTo };
}

type SyncState = Partial<
  Pick<
    SocialShopifyStore,
    'postSalesSyncedAt' | 'postSalesBackfillFrom' | 'postSalesState' | 'postSalesError'
  >
>;

async function saveState(store: SocialShopifyStore, data: SyncState): Promise<void> {
  await prisma.socialShopifyStore.updateMany({ where: sameStore(store), data });
}

/** How far the older orders are. Codes that changed during the run did not count for all of them. */
async function saveOlder({ store, startedAt, creators }: Run, from: Date | null): Promise<void> {
  await saveState(store, { postSalesBackfillFrom: from });
  // Looked up after saving: a code that changes later moves the date back by itself.
  const ofCreators = await creatorSalesRepository.changedSince(store, startedAt, creators);
  if (ofCreators) await postSalesRepository.readAgain({ id: store.id }, ofCreators);
  const changed = await prisma.socialSalesCode.findMany({
    where: {
      customerId: store.customerId,
      OR: [{ createdAt: { gte: startedAt } }, { deletedAt: { gte: startedAt } }],
    },
    select: { postGroup: true },
  });
  if (changed.length === 0) return;
  const groups = [...new Set(changed.map((code) => code.postGroup))];
  await postSalesRepository.readAgain({ id: store.id }, await firstOrderOf(store, groups));
}

/** The newest orders, then the older ones that are still to be read. */
async function readOrders(run: Run): Promise<Pick<SyncResult, 'ran' | 'state' | 'unfinished'>> {
  const { store, startedAt } = run;
  const { recent, older } = rangesOf(store, startedAt);
  // Written down first, so that a run that breaks off does not forget it.
  if (older) await postSalesRepository.readAgain({ id: store.id }, older);

  const newest = await readRange(run, { since: recent });
  if (newest.end === 'gone') return { ran: false, state: null, unfinished: false };
  if (newest.end === 'refused') {
    await saveState(store, { postSalesState: 'refused', postSalesError: run.refused });
    return { ran: true, state: 'refused', unfinished: false };
  }
  const isDone = newest.end === 'done';
  const state = !isDone ? 'capped' : run.journey ? 'ok' : 'codes_only';
  const syncedAt = isDone ? startedAt : newest.readUpTo;
  // Stopped by the rate limit before the first page: nothing is known that was not known before.
  if (!syncedAt) return { ran: true, state: null, unfinished: true };
  await saveState(store, {
    postSalesState: state,
    postSalesError: run.refused,
    postSalesSyncedAt: syncedAt,
  });
  if (!isDone) return { ran: true, state, unfinished: true };

  if (!older) {
    await saveOlder(run, null);
    return { ran: true, state, unfinished: false };
  }
  const { end, readUpTo } = await readRange(run, { since: older, before: recent });
  if (end === 'gone') return { ran: false, state: null, unfinished: false };
  if (end === 'done' || readUpTo) await saveOlder(run, end === 'done' ? null : readUpTo);
  return { ran: true, state, unfinished: end !== 'done' };
}

async function runSync(store: SocialShopifyStore, limits: RunLimits): Promise<SyncResult> {
  const none = { state: null, unfinished: false, limit: null };
  try {
    // From before the codes are loaded: one that is added or removed after this may be missed.
    const startedAt = new Date();
    const run: Run = {
      store,
      startedAt,
      token: await resolveStoreToken(store),
      context: await loadContext(store),
      creators: await creatorSalesRepository.loadContext(store),
      ...limits,
      ...{ journey: true, refused: null, limit: null },
    };
    const result = await readOrders(run);
    if (!run.journey && result.state === 'ok') {
      // Refused only while reading the older ones.
      await saveState(store, { postSalesState: 'codes_only', postSalesError: run.refused });
      result.state = 'codes_only';
    }
    return { ...result, error: run.refused, limit: run.limit };
  } catch (error) {
    if (isRateLimit(error)) return { ...none, ran: true, error: null, limit: error };
    // Other errors may quote what was being saved, so only their kind is written down.
    const known = error instanceof ShopifyApiError;
    const message = known ? error.message.slice(0, 512) : UNREADABLE;
    console.error(
      `[post-sales] store ${store.id}: ${known ? message : error instanceof Error ? error.name : 'unknown error'}`
    );
    await saveState(store, { postSalesError: message });
    return { ...none, ran: true, error: message };
  }
}

/** One read per store at a time, whether it is the worker's or somebody's "Refresh". */
async function withStoreLock<T>(storeId: string, work: () => Promise<T>): Promise<T | null> {
  const key = `social:post-sales:${storeId}`;
  const owner = randomToken(12);
  if (!(await redis.set(key, owner, 'EX', LOCK_SECONDS, 'NX'))) return null;
  const renewal = setInterval(() => {
    redis.eval(EXTEND_LOCK, 1, key, owner, LOCK_SECONDS).catch(() => undefined);
  }, LOCK_RENEW_MS);
  try {
    return await work();
  } finally {
    clearInterval(renewal);
    await redis.eval(RELEASE_LOCK, 1, key, owner).catch(() => undefined);
  }
}

/** Reads one store as far as the limits allow; null when another read is running or it is gone. */
async function readStore(storeId: string, limits: RunLimits): Promise<SyncResult> {
  const result = await withStoreLock(storeId, async () => {
    const store = await prisma.socialShopifyStore.findUnique({ where: { id: storeId } });
    if (!store) return null;
    const client = await prisma.socialCustomer.count({
      where: { id: store.customerId, organizationId: store.organizationId, deletedAt: null },
    });
    return client ? runSync(store, limits) : null;
  });
  return result ?? { ran: false, state: null, error: null, unfinished: false, limit: null };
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
   * Matches the orders that changed since the last read (worker). When Shopify's rate limit ends it,
   * that is thrown, so the queue goes on later; any other problem is saved for the screen and what
   * was known stays.
   */
  async syncStore(storeId: string): Promise<SyncResult> {
    const result = await readStore(storeId, IN_WORKER);
    if (result.limit) throw result.limit;
    return result;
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
    const { ran, state, error, unfinished, limit } = await readStore(store.id, IN_REQUEST);
    if (!ran) {
      throw new HttpError(409, 'The orders are being read right now. Look again in a minute.');
    }
    // Nothing was read before Shopify said stop.
    if (limit && !state) throw new HttpError(429, limit.message);
    if (unfinished) await enqueuePostSalesSync(store.id);
    // A refusal is a state of its own on the screen; this is a read that did not work.
    if (!state && error) throw new HttpError(502, error);
  },

  /** Everything the "Sales from posts" panel shows, for the last `days` days of the store. */
  async panel(
    client: Client,
    days: number
  ): Promise<Omit<PostSalesPanel, 'canEdit' | 'canApprove'>> {
    const store = await ownStore(client);
    const sampleLink = shortUrlFor(SAMPLE_CODE);
    if (!store) {
      return {
        store: { connected: false, name: null, url: null, linkTracking: false, sampleLink },
        sync: { syncedAt: null, unreadSince: null, state: null, error: null },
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
        sampleLink,
      },
      sync: {
        syncedAt: store.postSalesSyncedAt?.toISOString() ?? null,
        unreadSince: store.postSalesBackfillFrom?.toISOString() ?? null,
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

  /** Orders with this code count for the post; those since the post are read again next time. */
  async addCode(
    { organizationId, customerId }: Client,
    { postGroup, code }: { postGroup: string; code: string }
  ): Promise<{ id: string; code: string }> {
    const client = { organizationId, customerId };
    if (!(await publishedAt(client, [postGroup])).has(postGroup)) {
      throw new HttpError(404, 'This post was not found.');
    }
    const since = await firstOrderOf(client, [postGroup]);
    const row = await postSalesRepository.addCode(client, { code, postGroup }, since);
    return { id: row.id, code: row.code };
  },

  async removeCode({ organizationId, customerId }: Client, id: string): Promise<void> {
    const client = { organizationId, customerId };
    const row = await prisma.socialSalesCode.findFirst({
      where: { id, ...client, deletedAt: null },
      select: { id: true, postGroup: true },
    });
    if (!row) throw new HttpError(404, 'This code was not found.');
    const since = await firstOrderOf(client, [row.postGroup]);
    await postSalesRepository.removeCode({ id: row.id, customerId }, since);
  },
};
