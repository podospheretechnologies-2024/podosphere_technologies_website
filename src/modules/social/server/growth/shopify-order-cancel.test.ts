import { beforeEach, describe, expect, it, vi } from 'vitest';

const graphql = vi.fn();
vi.mock('server-only', () => ({}));
vi.mock('./shopify-token', () => ({ resolveStoreToken: async () => 'token' }));
vi.mock('./shopify.client', () => ({
  ShopifyApiError: class extends Error {
    constructor(message: string, public status: number, public isAuthError = false) {
      super(message);
    }
  },
  shopifyGraphql: (...args: unknown[]) => graphql(...args),
}));

import { ShopifyApiError } from './shopify.client';
import { cancelUnshippedCodOrder } from './shopify-order-cancel';

type Store = Parameters<typeof cancelUnshippedCodOrder>[0];
const store = (scopes: string | null = 'read_products,write_orders') =>
  ({ id: 's1', shopDomain: 'test.myshopify.com', scopes }) as Store;
const order = (over = {}) => ({
  order: {
    cancelledAt: null,
    displayFulfillmentStatus: 'UNFULFILLED',
    displayFinancialStatus: 'PENDING',
    totalReceivedSet: { shopMoney: { amount: '0.0' } },
    ...over,
  },
});
const accepted = { orderCancel: { orderCancelUserErrors: [] } };
const run = (s = store(), id = '7', wanted = true) =>
  cancelUnshippedCodOrder(s, id, async () => wanted, async () => undefined);
const cancels = () => graphql.mock.calls.filter(([, , query]) => String(query).startsWith('mutation'));

describe('cancelling a COD order in Shopify', () => {
  beforeEach(() => graphql.mockReset());

  it('cancels an unpaid, unshipped order and waits until Shopify shows it', async () => {
    graphql
      .mockResolvedValueOnce(order())
      .mockResolvedValueOnce(accepted)
      .mockResolvedValueOnce(order())
      .mockResolvedValueOnce(order({ cancelledAt: '2026-12-28T10:00:00Z' }));
    expect(await run()).toEqual({ done: true, already: false });
    expect(cancels()).toHaveLength(1);
    expect(cancels()[0][3]).toMatchObject({ id: 'gid://shopify/Order/7' });
  });

  it.each([
    ['shipped', { displayFulfillmentStatus: 'FULFILLED' }],
    ['being packed', { displayFulfillmentStatus: 'IN_PROGRESS' }],
    ['partly shipped', { displayFulfillmentStatus: 'PARTIALLY_FULFILLED' }],
    ['paid', { displayFinancialStatus: 'PAID' }],
    ['partly paid', { displayFinancialStatus: 'PARTIALLY_PAID' }],
    ['with money received', { totalReceivedSet: { shopMoney: { amount: '99.00' } } }],
  ])('leaves an order %s alone', async (_name, state) => {
    graphql.mockResolvedValueOnce(order(state));
    expect(await run()).toMatchObject({ done: false, asked: false });
    expect(cancels()).toHaveLength(0);
  });

  it('does nothing to an order that is already cancelled', async () => {
    graphql.mockResolvedValueOnce(order({ cancelledAt: '2026-12-28T09:00:00Z' }));
    expect(await run()).toEqual({ done: true, already: true });
    expect(cancels()).toHaveLength(0);
  });

  it('does not even ask without the permission or an order number', async () => {
    expect(await run(store('read_orders'))).toMatchObject({ done: false, asked: false });
    expect(await run(store(), 'x" }')).toMatchObject({ done: false, asked: false });
    expect(graphql).not.toHaveBeenCalled();
  });

  it('stops when the customer changed their mind right before', async () => {
    graphql.mockResolvedValueOnce(order());
    expect(await run(store(), '7', false)).toMatchObject({ done: false, stopped: true });
    expect(cancels()).toHaveLength(0);
  });

  it('passes on what Shopify refuses, and says so when the end is not known', async () => {
    graphql.mockResolvedValueOnce(order()).mockResolvedValueOnce({
      orderCancel: { orderCancelUserErrors: [{ message: 'Cannot cancel' }] },
    });
    expect(await run()).toMatchObject({ asked: false, reason: 'Shopify said: Cannot cancel' });

    graphql.mockReset().mockResolvedValueOnce(order()).mockResolvedValueOnce(accepted).mockResolvedValue(order());
    expect(await run()).toMatchObject({ done: false, asked: true });

    graphql.mockReset().mockResolvedValueOnce(order()).mockRejectedValueOnce(new Error('timeout'));
    expect(await run()).toMatchObject({ done: false, asked: true });

    graphql.mockReset().mockResolvedValueOnce(order()).mockRejectedValueOnce(new ShopifyApiError('rate limit', 429));
    expect(await run()).toMatchObject({ done: false, asked: false, reason: 'rate limit' });

    graphql.mockReset().mockResolvedValueOnce(order()).mockRejectedValueOnce(new ShopifyApiError('down', 502));
    expect(await run()).toMatchObject({ done: false, asked: true });
  });
});
