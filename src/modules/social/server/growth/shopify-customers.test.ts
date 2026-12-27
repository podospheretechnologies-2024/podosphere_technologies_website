import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ SHOPIFY_API_VERSION: '2026-07' }) }));
const { fetchPublicUrl } = vi.hoisted(() => ({ fetchPublicUrl: vi.fn() }));
vi.mock('@/shared/server/public-fetch', () => ({ fetchPublicUrl }));

import { boughtTogether, fetchStoreCustomers, shortName, toOrder, type OrderNode } from './shopify-customers';

const money = (amount: string) => ({ shopMoney: { amount } });
type Line = OrderNode['lineItems']['nodes'][number];
const line = (title: string, amount: string, extra: Partial<Line> = {}): Line => ({
  title,
  variantTitle: 'Default Title',
  quantity: 1,
  currentQuantity: 1,
  isGiftCard: false,
  customAttributes: [],
  discountedTotalSet: money(amount),
  ...extra,
});
const order = (name: string, lines: Line[], extra: Partial<OrderNode> = {}): OrderNode => ({
  name,
  createdAt: '2026-12-20T10:00:00Z',
  cancelledAt: null,
  test: false,
  displayFinancialStatus: 'PAID',
  displayFulfillmentStatus: 'FULFILLED',
  paymentGatewayNames: ['razorpay'],
  discountCodes: [],
  note: null,
  customAttributes: [],
  currentTotalPriceSet: money('500.0'),
  customer: { firstName: 'Asha', lastName: 'Sample', numberOfOrders: '3', tier: { value: 'Gold' } },
  lineItems: { pageInfo: { hasNextPage: false }, nodes: lines },
  ...extra,
});

let pages: OrderNode[][];
let refuse: (query: string, variables: Record<string, unknown>) => { status: number; body: unknown } | null;
let asked: { query: string; variables: Record<string, unknown> }[];

beforeEach(() => {
  pages = [[order('#1', [line('Serum', '500.0'), line('Cream', '300.0')], { discountCodes: ['ASHA10'] })]];
  refuse = () => null;
  asked = [];
  fetchPublicUrl.mockReset();
  fetchPublicUrl.mockImplementation(async (_url: string, init: { body: string }) => {
    const request = JSON.parse(init.body) as (typeof asked)[number];
    asked.push(request);
    const no = refuse(request.query, request.variables);
    if (no) return { response: new Response(JSON.stringify(no.body), { status: no.status }) };
    const page = Number(request.variables.after ?? 0);
    const data = request.query.includes('customerSegmentMembers')
      ? {
          customerSegmentMembers: {
            totalCount: 22,
            edges: [
              {
                node: {
                  firstName: 'Asha',
                  lastName: 'Sample',
                  numberOfOrders: '11',
                  amountSpent: { amount: '10864.96' },
                  tier: null,
                },
              },
            ],
          },
        }
      : { orders: { pageInfo: { hasNextPage: page + 1 < pages.length, endCursor: String(page + 1) }, nodes: pages[page] } };
    return { response: new Response(JSON.stringify({ data }), { status: 200 }) };
  });
});

const NOW = Date.parse('2026-12-27T00:00:00Z');
const read = (names = true) => fetchStoreCustomers('demo-store.myshopify.com', 'token', names, NOW);
const denied = { status: 200, body: { errors: [{ message: 'Access denied', extensions: { code: 'ACCESS_DENIED' } }] } };

describe('fetchStoreCustomers', () => {
  it('reads the orders of the last 30 days and the repeat customers', async () => {
    const answer = await read();
    expect(asked[0].variables.query).toBe("created_at:>='2026-11-27T00:00:00.000Z'");
    expect(answer.orders[0]).toMatchObject({ name: '#1', total: 500, customer: { name: 'Asha S.', orders: 3, tier: 'Gold' } });
    expect(answer.repeat).toEqual({ total: 22, top: [{ id: '1', name: 'Asha S.', orders: 11, spent: 10864.96, tier: null }] });
    expect(answer).toMatchObject({ ordersRead: 1, capped: false, errors: {} });
  });

  it('shows codes with names', async () => {
    expect((await read()).orders[0].codes).toEqual(['ASHA10']);
  });

  it('never asks for a phone, email or address, and asks for names only when they may be seen', async () => {
    const answer = await read(false);
    // Hidden even if Shopify sent them.
    expect(answer.namesVisible).toBe(false);
    expect(JSON.stringify(answer)).not.toMatch(/Asha|Sample|ASHA10/);
    for (const { query, variables } of asked) {
      expect(query).not.toMatch(/phone|email|address|displayName/i);
      expect(query.match(/(first|last)Name/g)).toHaveLength(2);
      expect(query.match(/(first|last)Name @include\(if: \$names\)/g)).toHaveLength(2);
      expect(variables.names).toBe(false);
    }
  });

  it('stops after four pages and says that there are more orders', async () => {
    pages = Array.from({ length: 6 }, (_, i) => [order(`#${i}`, [line('Serum', '1')])]);
    expect(await read()).toMatchObject({ ordersRead: 4, capped: true });
  });

  it('leaves out test orders, and counts nothing from cancelled ones', async () => {
    const lines = [line('Serum', '500'), line('Mask', '0')];
    pages = [[order('#1', lines, { test: true }), order('#2', lines, { cancelledAt: '2026-12-21T00:00:00Z' })]];
    const answer = await read();
    expect(answer.orders.map((o) => [o.name, o.cancelled])).toEqual([['#2', true]]);
    expect(answer).toMatchObject({ ordersRead: 0, together: [], gifts: { freeGiftOrders: 0 } });
  });

  it('keeps the other part when Shopify refuses one', async () => {
    refuse = (query) => (query.includes('customerSegmentMembers') ? denied : null);
    const answer = await read();
    expect(answer.orders).toHaveLength(1);
    expect(answer.repeat.top).toEqual([]);
    expect(answer.errors).toEqual({ repeat: expect.stringMatching(/protected customer data/) });
  });

  it('still shows the orders without names when Shopify refuses names', async () => {
    const noNames = { status: 200, body: { data: null, errors: [{ message: 'This app is not approved to use the firstName field.' }] } };
    refuse = (_query, variables) => (variables.names ? noNames : null);
    pages[0][0].customer!.firstName = undefined;
    pages[0][0].customer!.lastName = undefined;
    const answer = await read();
    expect(answer.namesVisible).toBe(false);
    expect(answer.orders[0].customer).toEqual({ name: null, orders: 3, tier: 'Gold' });
    expect(answer.repeat.top).toHaveLength(1);
    expect(answer.errors).toEqual({ customers: expect.stringMatching(/protected customer data/) });
  });

  it('still shows products and gifts when Shopify refuses customers', async () => {
    refuse = (query, variables) => (variables.customers || query.includes('customerSegmentMembers') ? denied : null);
    pages = [[order('#1', [line('Serum', '500'), line('Mask', '0')], { customer: undefined })]];
    const answer = await read();
    expect(answer.orders[0]).toMatchObject({ customer: null, items: [{ title: 'Serum' }, { title: 'Mask', free: true }] });
    expect(Object.keys(answer.errors).sort()).toEqual(['customers', 'repeat']);
  });

  it('says why when Shopify refuses the orders too, and keeps a reason of our own', async () => {
    refuse = (query) => (query.includes('RecentOrders') ? { status: 403, body: 'blocked by the IP allowlist' } : null);
    const answer = await read();
    expect(answer.orders).toEqual([]);
    expect(answer.repeat.total).toBe(22);
    expect(answer.errors).toEqual({ orders: expect.stringMatching(/IP allowlist/) });
  });

  it.each([401, 429, 503])('fails as a whole on HTTP %i', async (status) => {
    refuse = () => ({ status, body: {} });
    await expect(read()).rejects.toMatchObject({ status });
  });

  it('counts the gifts', async () => {
    pages = [
      [
        order('#1', [line('Serum', '500'), line('Mask', '0')], { note: 'It is a gift, please wrap' }),
        order('#2', [line('Cream', '300'), line('Mask', '0')], { paymentGatewayNames: ['gift_card', 'razorpay'] }),
        order('#3', [line('Gift card', '1000', { isGiftCard: true })]),
        order('#4', [line('Serum', '0')]),
      ],
    ];
    const answer = await read();
    expect(answer.gifts).toEqual({
      freeGiftOrders: 2,
      freeGifts: [{ title: 'Mask', orders: 2 }],
      giftCardOrders: 1,
      paidWithGiftCard: 1,
      wrapOrNote: 1,
    });
    // The words of the note stay on the server.
    expect(JSON.stringify(answer)).not.toContain('please wrap');
  });
});

describe('toOrder', () => {
  const wraps = (key: string, value: string | null) => toOrder(order('#1', [line('Serum', '1')], { customAttributes: [{ key, value }] }), true).giftWrapOrNote;
  const noted = (note: string) => toOrder(order('#1', [line('Serum', '1')], { note }), true).giftWrapOrNote;

  it('knows a gift wish from an empty, refused or internal field', () => {
    expect(wraps('Gift wrap', 'Yes')).toBe(true);
    expect(wraps('gift_message', 'Happy birthday')).toBe(true);
    expect(wraps('is_gift', 'true')).toBe(true);
    expect(wraps('Is this a gift?', 'Yes')).toBe(true);
    expect(wraps('Free gift', 'Yes')).toBe(false);
    expect(wraps('Gift wrap', 'No')).toBe(false);
    expect(wraps('Gift wrap', 'No thanks')).toBe(false);
    expect(wraps('Gift message', ' ')).toBe(false);
    expect(wraps('Gift message', null)).toBe(false);
    expect(wraps('_gift_app_session', 'abc')).toBe(false);
    expect(toOrder(order('#1', [line('Serum', '1', { customAttributes: [{ key: 'Gift wrap', value: 'Red paper' }] })]), true).giftWrapOrNote).toBe(true);
    expect(noted('Please gift wrap this')).toBe(true);
    expect(noted('Free gift not received, call the customer')).toBe(false);
    expect(noted('GIFT10 did not work')).toBe(false);
  });

  it('shows a returned product with the quantity that was bought', () => {
    const { items } = toOrder(order('#1', [line('Serum', '500', { quantity: 2, currentQuantity: 0, variantTitle: '30 ml' })]), true);
    expect(items).toEqual([{ title: 'Serum', variant: '30 ml', quantity: 2, giftCard: false, free: false, removed: true }]);
  });
});

describe('boughtTogether', () => {
  it('counts a pair once per order, whatever the sequence, without gifts', () => {
    const orders = [
      order('#1', [line('Serum', '5'), line('Cream', '3'), line('Mask', '0')]),
      order('#2', [line('Cream', '3'), line('Serum', '5'), line('Serum', '5'), line('Mask', '0')]),
      order('#3', [line('Serum', '5'), line('Soap', '1')]),
    ].map((node) => toOrder(node, true));
    expect(boughtTogether(orders)).toEqual([{ products: ['Cream', 'Serum'], orders: 2 }]);
  });
});

describe('shortName', () => {
  it('gives a first name and an initial, never contact details', () => {
    expect(shortName({ firstName: ' Asha ', lastName: 'sample' })).toBe('Asha S.');
    expect(shortName({ firstName: 'Asha', lastName: null })).toBe('Asha');
    expect(shortName({ firstName: null, lastName: 'Sample' })).toBe('Sample');
    expect(shortName({ firstName: 'Asha Kumari Sample', lastName: '' })).toBe('Asha S.');
    expect(shortName({ firstName: null, lastName: 'Asha Sample' })).toBe('Asha S.');
    expect(shortName({ firstName: '98 00 00 000 0', lastName: 'a@example.com' })).toBeNull();
    expect(shortName({})).toBeNull();
  });
});
