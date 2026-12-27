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

const ORDERS_QUERY = `query RecentOrders($first: Int!, $after: String, $query: String!, $names: Boolean!) {
  orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes {
      name createdAt cancelledAt test displayFinancialStatus displayFulfillmentStatus
      paymentGatewayNames discountCodes note
      customAttributes { key value }
      currentTotalPriceSet { shopMoney { amount } }
      customer { firstName @include(if: $names) lastName @include(if: $names) numberOfOrders ${TIER} }
      lineItems(first: 20) {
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
      node { id firstName @include(if: $names) lastName @include(if: $names) numberOfOrders amountSpent { amount } ${TIER} }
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
  customer: Person | null;
  lineItems: {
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

/** "Priya S." Some checkouts put a phone number or an email in the name; that is not shown. */
export function shortName(person: Pick<Person, 'firstName' | 'lastName'>): string | null {
  const clean = (value: string | null | undefined) => (value && !/@|\d{4}/.test(value) ? value.trim() : '');
  const first = clean(person.firstName);
  const last = clean(person.lastName);
  if (!first) return last || null;
  return last ? `${first} ${[...last][0]!.toUpperCase()}.` : first;
}

const GIFT_WORDS = /\bgift/i;

/** "Gift wrap: Yes" counts, "Gift wrap: No" does not. Keys that start with _ are an app's own. */
function asksForGift(attributes: readonly Attribute[]): boolean {
  return attributes.some(
    ({ key, value }) => !key.startsWith('_') && GIFT_WORDS.test(key) && Boolean(value?.trim()) && !/^(no|false|0|none|off)$/i.test(value!.trim())
  );
}

export function toOrder(node: OrderNode): StoreOrder {
  const amounts = node.lineItems.nodes.map((line) => Number.parseFloat(line.discountedTotalSet.shopMoney.amount) || 0);
  const paidFor = amounts.some((amount) => amount > 0);
  return {
    name: node.name,
    createdAt: node.createdAt,
    cancelled: Boolean(node.cancelledAt),
    total: Number.parseFloat(node.currentTotalPriceSet.shopMoney.amount) || 0,
    payment: node.displayFinancialStatus,
    delivery: node.displayFulfillmentStatus,
    codes: node.discountCodes,
    customer: node.customer && {
      name: shortName(node.customer),
      orders: Number(node.customer.numberOfOrders) || 0,
      tier: node.customer.tier?.value.trim() || null,
    },
    items: node.lineItems.nodes.map((line, i) => ({
      title: line.title,
      variant: line.variantTitle && line.variantTitle !== 'Default Title' ? line.variantTitle : null,
      quantity: line.currentQuantity || line.quantity,
      giftCard: line.isGiftCard,
      free: paidFor && amounts[i] === 0,
      removed: line.currentQuantity === 0,
    })),
    paidWithGiftCard: node.paymentGatewayNames.includes('gift_card'),
    giftWrapOrNote:
      GIFT_WORDS.test(node.note ?? '') || asksForGift(node.customAttributes) || node.lineItems.nodes.some((line) => asksForGift(line.customAttributes)),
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

async function readOrders(shopDomain: string, token: string, names: boolean, now: number) {
  const query = `created_at:>='${new Date(now - PERIOD_DAYS * DAY_MS).toISOString()}'`;
  const orders: StoreOrder[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data: { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: OrderNode[] } } =
      await shopifyGraphql(shopDomain, token, ORDERS_QUERY, { first: PAGE_SIZE, after, query, names });
    orders.push(...data.orders.nodes.filter((node) => !node.test).map(toOrder));
    if (!data.orders.pageInfo.hasNextPage) return { orders, capped: false };
    after = data.orders.pageInfo.endCursor;
  }
  return { orders, capped: true };
}

async function readRepeat(shopDomain: string, token: string, names: boolean): Promise<StoreCustomers['repeat']> {
  const { customerSegmentMembers: members } = await shopifyGraphql<{
    customerSegmentMembers: { totalCount: number; edges: { node: Person & { id: string; amountSpent: { amount: string } | null } }[] };
  }>(shopDomain, token, REPEAT_QUERY, { first: SHOWN_CUSTOMERS, names });
  return {
    total: members.totalCount,
    top: members.edges.map(({ node }, i): RepeatCustomer => ({
      // A row number, not Shopify's customer id: the page needs only a key.
      id: String(i + 1),
      name: shortName(node),
      orders: Number(node.numberOfOrders) || 0,
      spent: Number.parseFloat(node.amountSpent?.amount ?? '') || 0,
      tier: node.tier?.value.trim() || null,
    })),
  };
}

/** A part Shopify refuses stays empty with its reason; any other problem is thrown. */
export async function fetchStoreCustomers(shopDomain: string, token: string, names: boolean, now = Date.now()): Promise<StoreCustomers> {
  const errors: StoreCustomers['errors'] = {};
  const orRefused = <T>(part: 'orders' | 'repeat', load: Promise<T>, empty: T) =>
    load.catch((error: unknown) => {
      errors[part] = refusalOf(error);
      return empty;
    });
  const [recent, repeat] = await Promise.all([
    orRefused('orders', readOrders(shopDomain, token, names, now), { orders: [], capped: false }),
    orRefused('repeat', readRepeat(shopDomain, token, names), { total: 0, top: [] }),
  ]);
  const real = recent.orders.filter((order) => !order.cancelled);
  return {
    namesVisible: names,
    days: PERIOD_DAYS,
    ordersRead: real.length,
    capped: recent.capped,
    orders: recent.orders.slice(0, SHOWN_ORDERS),
    together: boughtTogether(real),
    gifts: countGifts(real),
    repeat,
    errors,
  };
}
