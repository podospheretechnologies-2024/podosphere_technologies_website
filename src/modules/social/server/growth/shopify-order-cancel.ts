import 'server-only';
import type { SocialShopifyStore } from '@/generated/prisma/client';
import { hasShopifyScope } from '../../config/shopify-scopes';
import { ShopifyApiError, shopifyGraphql } from './shopify.client';
import { resolveStoreToken } from './shopify-token';

export type CancelResult =
  /** Shopify shows the order as cancelled. */
  | { done: true; already: boolean }
  /** `asked`: Shopify took the request but has not shown the result yet. */
  | { done: false; asked: boolean; reason: string; stopped?: true };

interface OrderState {
  order: {
    cancelledAt: string | null;
    displayFulfillmentStatus: string;
    displayFinancialStatus: string | null;
    totalReceivedSet: { shopMoney: { amount: string } };
  } | null;
}

const ORDER_STATE = `query OrderBeforeCancel($id: ID!) {
  order(id: $id) {
    cancelledAt
    displayFulfillmentStatus
    displayFinancialStatus
    totalReceivedSet { shopMoney { amount } }
  }
}`;

// No refundMethod: nothing was paid, so there is nothing to give back.
const CANCEL = `mutation CancelCodOrder($id: ID!, $note: String) {
  orderCancel(orderId: $id, reason: CUSTOMER, restock: true, notifyCustomer: false, staffNote: $note) {
    job { id }
    orderCancelUserErrors { message }
  }
}`;

/** Shopify cancels in the background; it is usually done within a few seconds. */
const CHECKS = 5;
const CHECK_EVERY_MS = 2_000;

const refused = (reason: string): CancelResult => ({ done: false, asked: false, reason });

/**
 * Cancels one cash-on-delivery order in the store. Only an order that Shopify shows as unpaid and
 * not packed or shipped; every other one is left to a person. Needs write_orders.
 */
export async function cancelUnshippedCodOrder(
  store: SocialShopifyStore,
  orderId: string,
  /** Asked right before the cancel: the customer or the team may have changed it meanwhile. */
  stillWanted: () => Promise<boolean>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
): Promise<CancelResult> {
  if (!/^\d+$/.test(orderId)) return refused('the order number in Shopify is not known');
  const scopes = (store.scopes ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (scopes.length > 0 && !hasShopifyScope(scopes, 'write_orders')) {
    return refused('the Shopify app may not cancel orders (write_orders)');
  }

  const id = `gid://shopify/Order/${orderId}`;
  let asked = false;
  try {
    const token = await resolveStoreToken(store);
    const read = async () =>
      (await shopifyGraphql<OrderState>(store.shopDomain, token, ORDER_STATE, { id })).order;

    const order = await read();
    if (!order) return refused('the order was not found in Shopify');
    if (order.cancelledAt) return { done: true, already: true };
    if (order.displayFulfillmentStatus !== 'UNFULFILLED') {
      return refused('the order is already being packed or shipped');
    }
    if (order.displayFinancialStatus !== 'PENDING' || Number(order.totalReceivedSet.shopMoney.amount) !== 0) {
      return refused('the order has a payment');
    }

    if (!(await stillWanted())) return { ...refused('it is no longer wanted'), stopped: true } as CancelResult;

    // From here on a lost answer may still have cancelled it.
    asked = true;
    const { orderCancel } = await shopifyGraphql<{
      orderCancel: { orderCancelUserErrors: { message: string }[] } | null;
    }>(store.shopDomain, token, CANCEL, { id, note: 'Customer replied NO to the COD question on WhatsApp.' });
    const errors = orderCancel?.orderCancelUserErrors ?? [];
    if (errors.length > 0) {
      return refused(`Shopify said: ${errors.map((e) => e.message).join('; ').slice(0, 160)}`);
    }

    for (let check = 0; check < CHECKS; check += 1) {
      await wait(CHECK_EVERY_MS);
      if ((await read())?.cancelledAt) return { done: true, already: false };
    }
    return { done: false, asked, reason: 'Shopify has not confirmed it yet' };
  } catch (error) {
    // A 4xx is Shopify's own no. Anything else leaves open whether the cancel went through.
    if (asked && !(error instanceof ShopifyApiError && error.status < 500)) {
      return { done: false, asked, reason: 'Shopify has not confirmed it yet' };
    }
    return refused(error instanceof ShopifyApiError ? error.message.slice(0, 200) : 'Shopify could not be reached');
  }
}
