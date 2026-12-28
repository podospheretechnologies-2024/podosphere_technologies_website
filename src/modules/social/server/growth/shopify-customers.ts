import 'server-only';
import type { RepeatCustomer, StoreCustomers, StoreGifts, StoreOrder } from '@/modules/social/types/store-customers';
import { refusalOf } from './shopify-insights';
import { shopifyGraphql } from './shopify.client';

/**
 * Recent orders, repeat customers, products bought together, loyalty tier and gifts. Read live and
 * never saved, because it is about people. Names are only asked for when the user may see them;
 * phone, email and address never. A gift note is read to know that there is one, its text stays here.
 *
 * Permissions: read_orders (last 60 days) and read_customers, with protected customer data incl. name.
 */

const PERIOD_DAYS = 30;
const PAGE_SIZE = 50;
const MAX_PAGES = 4;
const SHOWN_ORDERS = 25;
const SHOWN_CUSTOMERS = 15;
const TOP = 8;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Smile.io writes only the tier's name to Shopify; the points stay in Smile. */
const TIER = 'tier: metafield(namespace: "smile", key: "vip_tier_name") { value }';

const ORDERS_QUERY = `query RecentOrders($first: Int!, $after: String, $query: String!, $names: Boolean!, $customers: Boolean!) {
  orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes {
      name createdAt cancelledAt test displayFinancialStatus displayFulfillmentStatus
      paymentGatewayNames discountCodes note
      customAttributes { key value }
      currentTotalPriceSet { shopMoney { amount } }
      customer @include(if: $customers) { firstName @include(if: $names) lastName @include(if: $names) numberOfOrders ${TIER} }
      lineItems(first: 20) {
        pageInfo { hasNextPage }
        nodes {
          title variantTitle quantity currentQuantity isGiftCard
          customAttributes { key value }
          discountedTotalSet(withCodeDiscounts: true) { shopMoney { amount } }
        }
      }
    }
  }
}`;

const REPEAT_QUERY = `query RepeatCustomers($first: Int!, $names: Boolean!) {
  customerSegmentMembers(first: $first, query: "number_of_orders >= 2", sortKey: "amount_spent", reverse: true) {
    totalCount
    edges {
      node { firstName @include(if: $names) lastName @include(if: $names) numberOfOrders amountSpent { amount } ${TIER} }
    }
  }
}`;

interface Money {
  shopMoney: { amount: string };
}
interface Attribute {
  key: string;
  value: string | null;
}
interface Person {
  firstName?: string | null;
  lastName?: string | null;
  numberOfOrders: string;
  tier: { value: string } | null;
}
export interface OrderNode {
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  test: boolean;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string;
  paymentGatewayNames: string[];
  discountCodes: string[];
  note: string | null;
  customAttributes: Attribute[];
  currentTotalPriceSet: Money;
  customer?: Person | null;
  lineItems: {
    pageInfo: { hasNextPage: boolean };
    nodes: {
      title: string;
      variantTitle: string | null;
      quantity: number;
      currentQuantity: number;
      isGiftCard: boolean;
      customAttributes: Attribute[];
      discountedTotalSet: Money;
    }[];
  };
}

/** "Priya S.", also when the whole name sits in one field. A phone number or email in the name is not shown. */
export function shortName(person: Pick<Person, 'firstName' | 'lastName'>): string | null {
  const words = [person.firstName, person.lastName]
    .filter((part) => part && !part.includes('@') && part.replace(/\D/g, '').length < 4)
    .join(' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 2) return words[0] ?? null;
  return `${words[0]} ${[...words.at(-1)!][0]!.toUpperCase()}.`;
}

/** A wish for wrapping or a message. "Free gift" or a code like GIFT10 is not one. */
const GIFT_FIELD = /gift ?(wrap|messag|note|pack)|(^|\b(is|this|a|for) )gift$/;
const GIFT_NOTE = /gift[ -]?(wrap|messag|note|pack)|\b(is|it's|its|as) a gift\b/i;

/** "Gift wrap: Yes" counts, "Gift wrap: No thanks" does not. Keys that start with _ are an app's own. */
function asksForGift(attributes: readonly Attribute[]): boolean {
  return attributes.some(({ key, value }) => {
    const field = key.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
    return !key.startsWith('_') && GIFT_FIELD.test(field) && Boolean(value?.trim()) && !/^(no|false|0|none|off)\b/i.test(value!.trim());
  });
}

/** `names`: the user may see customers' names. */
export function toOrder(node: OrderNode, names: boolean): StoreOrder {
  const amounts = node.lineItems.nodes.map((line) => Number.parseFloat(line.discountedTotalSet.shopMoney.amount) || 0);
  const paidFor = amounts.some((amount) => amount > 0);
  const free = amounts.map((amount) => paidFor && amount === 0);
  return {
    name: node.name,
    createdAt: node.createdAt,
    cancelled: Boolean(node.cancelledAt),
    total: Number.parseFloat(node.currentTotalPriceSet.shopMoney.amount) || 0,
    payment: node.displayFinancialStatus,
    delivery: node.displayFulfillmentStatus,
    codes: names ? node.discountCodes : [],
    customer: node.customer
      ? {
          name: names ? shortName(node.customer) : null,
          orders: Number(node.customer.numberOfOrders) || 0,
          tier: node.customer.tier?.value.trim() || null,
        }
      : null,
    items: node.lineItems.nodes.map((line, i) => ({
      title: line.title,
      variant: line.variantTitle && line.variantTitle !== 'Default Title' ? line.variantTitle : null,
      quantity: line.currentQuantity || line.quantity,
      giftCard: line.isGiftCard,
      free: free[i]!,
      removed: line.currentQuantity === 0,
    })),
    moreItems: node.lineItems.pageInfo.hasNextPage,
    paidWithGiftCard: node.paymentGatewayNames.includes('gift_card'),
    giftWrapOrNote:
      GIFT_NOTE.test(node.note ?? '') ||
      asksForGift(node.customAttributes) ||
      node.lineItems.nodes.some((line, i) => !free[i] && asksForGift(line.customAttributes)),
  };
}

function countUp<K>(counts: Map<K, number>, key: K) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** Pairs that were in the same order at least twice. Free gifts and gift cards say nothing about taste. */
export function boughtTogether(orders: readonly StoreOrder[]): StoreCustomers['together'] {
  const pairs = new Map<string, number>();
  for (const order of orders) {
    const titles = [...new Set(order.items.filter((i) => !i.free && !i.giftCard && !i.removed).map((i) => i.title))].sort();
    titles.forEach((a, i) => titles.slice(i + 1).forEach((b) => countUp(pairs, JSON.stringify([a, b]))));
  }
  return [...pairs]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP)
    .map(([pair, count]) => ({ products: JSON.parse(pair) as [string, string], orders: count }));
}

export function countGifts(orders: readonly StoreOrder[]): StoreGifts {
  const gifts = new Map<string, number>();
  let freeGiftOrders = 0;
  for (const order of orders) {
    const free = new Set(order.items.filter((i) => i.free && !i.removed).map((i) => i.title));
    if (free.size) freeGiftOrders += 1;
    free.forEach((title) => countUp(gifts, title));
  }
  return {
    freeGiftOrders,
    freeGifts: [...gifts].sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([title, count]) => ({ title, orders: count })),
    giftCardOrders: orders.filter((o) => o.items.some((i) => i.giftCard && !i.removed)).length,
    paidWithGiftCard: orders.filter((o) => o.paidWithGiftCard).length,
    wrapOrNote: orders.filter((o) => o.giftWrapOrNote).length,
  };
}

/** How much about people a query asks for. */
type People = 'names' | 'no names' | 'none';

async function readOrders(shopDomain: string, token: string, people: People, names: boolean, now: number) {
  const query = `created_at:>='${new Date(now - PERIOD_DAYS * DAY_MS).toISOString()}'`;
  const orders: StoreOrder[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data: { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: OrderNode[] } } =
      await shopifyGraphql(shopDomain, token, ORDERS_QUERY, {
        first: PAGE_SIZE,
        after,
        query,
        names: people === 'names',
        customers: people !== 'none',
      });
    orders.push(...data.orders.nodes.filter((node) => !node.test).map((node) => toOrder(node, names)));
    if (!data.orders.pageInfo.hasNextPage) return { orders, capped: false };
    after = data.orders.pageInfo.endCursor;
  }
  return { orders, capped: true };
}

async function readRepeat(shopDomain: string, token: string, people: People): Promise<StoreCustomers['repeat']> {
  const names = people === 'names';
  const { customerSegmentMembers: members } = await shopifyGraphql<{
    customerSegmentMembers: { totalCount: number; edges: { node: Person & { amountSpent: { amount: string } | null } }[] };
  }>(shopDomain, token, REPEAT_QUERY, { first: SHOWN_CUSTOMERS, names });
  return {
    total: members.totalCount,
    top: members.edges.map(({ node }, i): RepeatCustomer => ({
      // A row number, not Shopify's customer id: the page needs only a key.
      id: String(i + 1),
      name: names ? shortName(node) : null,
      orders: Number(node.numberOfOrders) || 0,
      spent: Number.parseFloat(node.amountSpent?.amount ?? '') || 0,
      tier: node.tier?.value.trim() || null,
    })),
  };
}

/**
 * Shopify refuses a whole query when one field in it is not allowed, so a refused query is tried
 * again with less about people. `refused` is the last refusal; `value` is null when nothing was
 * allowed. Any other problem is thrown.
 */
async function askForLess<T>(steps: readonly People[], load: (people: People) => Promise<T>) {
  let refused: string | undefined;
  for (const people of steps) {
    try {
      return { value: await load(people), people, refused };
    } catch (error) {
      refused = refusalOf(error);
    }
  }
  return { value: null, people: null, refused };
}

export async function fetchStoreCustomers(shopDomain: string, token: string, names: boolean, now = Date.now()): Promise<StoreCustomers> {
  const steps: People[] = names ? ['names', 'no names'] : ['no names'];
  const [recent, repeat] = await Promise.all([
    askForLess([...steps, 'none'], (people) => readOrders(shopDomain, token, people, names, now)),
    askForLess(steps, (people) => readRepeat(shopDomain, token, people)),
  ]);
  const orders = recent.value?.orders ?? [];
  const real = orders.filter((order) => !order.cancelled);
  return {
    namesVisible: names && [recent, repeat].every((part) => !part.value || part.people === 'names'),
    days: PERIOD_DAYS,
    ordersRead: real.length,
    capped: recent.value?.capped ?? false,
    orders: orders.slice(0, SHOWN_ORDERS),
    together: boughtTogether(real),
    gifts: countGifts(real),
    repeat: repeat.value ?? { total: 0, top: [] },
    errors: {
      ...(recent.value ? {} : { orders: recent.refused }),
      ...(repeat.value ? {} : { repeat: repeat.refused }),
      ...(recent.value && recent.refused ? { customers: recent.refused } : {}),
    },
  };
}
