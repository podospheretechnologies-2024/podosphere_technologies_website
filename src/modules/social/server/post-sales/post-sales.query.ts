import 'server-only';
import { shopifyGraphql } from '../growth/shopify.client';
import type { OrderToMatch, OrderVisit } from './post-sales.match';

/**
 * Orders with their coupon codes and where the customer came from. Nothing about the person is
 * asked for: no name, contact, address, order name or note.
 *
 * Permissions: read_orders (last 60 days). `customerJourneySummary` also needs protected customer
 * data to be allowed for the app; without that the orders are read with codes only.
 */

export const PAGE_SIZE = 50;
/** read_orders only returns the last 60 days of orders. */
export const ORDER_HISTORY_DAYS = 60;

const VISIT = `{
  source sourceType landingPage
  utmParameters { source medium campaign term content }
}`;

export const ORDERS_QUERY = `query PostSales($first: Int!, $after: String, $query: String!, $journey: Boolean!) {
  orders(first: $first, after: $after, query: $query, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id createdAt updatedAt cancelledAt test discountCodes
      currentTotalPriceSet { shopMoney { amount currencyCode } }
      customerJourneySummary @include(if: $journey) {
        ready customerOrderIndex
        firstVisit ${VISIT}
        lastVisit ${VISIT}
      }
    }
  }
}`;

export interface SaleOrder {
  id: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  test: boolean;
  discountCodes: string[];
  currentTotalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
  customerJourneySummary?: {
    ready: boolean;
    customerOrderIndex: number | null;
    firstVisit: OrderVisit | null;
    lastVisit: OrderVisit | null;
  } | null;
}

export interface OrderPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: SaleOrder[];
}

/** Orders that changed since then and, if given, before another moment. */
export interface OrderRange {
  since: Date;
  before?: Date;
}

/** One page of the orders in that range, the ones that changed first come first. */
export async function fetchOrderPage(
  shopDomain: string,
  token: string,
  { since, before, after, journey }: OrderRange & { after: string | null; journey: boolean }
): Promise<OrderPage> {
  const data = await shopifyGraphql<{ orders: OrderPage }>(shopDomain, token, ORDERS_QUERY, {
    first: PAGE_SIZE,
    after,
    query: [
      `updated_at:>='${since.toISOString()}'`,
      ...(before ? [`updated_at:<'${before.toISOString()}'`] : []),
    ].join(' AND '),
    journey,
  });
  return data.orders;
}

export function toOrder(node: SaleOrder): OrderToMatch {
  return {
    createdAt: node.createdAt,
    discountCodes: node.discountCodes,
    journey: node.customerJourneySummary ?? null,
  };
}
