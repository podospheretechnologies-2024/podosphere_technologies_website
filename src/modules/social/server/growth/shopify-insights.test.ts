import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ SHOPIFY_API_VERSION: '2026-07' }) }));
const { fetchPublicUrl } = vi.hoisted(() => ({ fetchPublicUrl: vi.fn() }));
vi.mock('@/shared/server/public-fetch', () => ({ fetchPublicUrl }));

import { fetchStoreInsights, insightsDue, parseFunnel, parseRows, parseSales, parseStock } from './shopify-insights';

const table = (rows: Record<string, unknown>[]) => ({ columns: Object.keys(rows[0] ?? {}), rows });

/** Answers in the shape Shopify gives: numbers as text, a missing name as null. */
const REPORTS: [RegExp, Record<string, unknown>[]][] = [
  [
    /returning_customer_rate/,
    [
      {
        total_sales: '3912',
        discounts: '-978',
        returns: '0',
        orders: '2',
        average_order_value: '1956',
        returning_customer_rate: '0.5',
        comparison_total_sales__previous_period: '2912',
        comparison_orders__previous_period: '2',
      },
    ],
  ],
  [/FROM sessions/, [{ sessions: '279', sessions_with_cart_additions: '16', conversion_rate: '0.0071' }]],
  [
    /product_title/,
    [
      { product_id: '11', product_title: 'Serum', net_items_sold: '2', orders: '2', total_sales: '1536' },
      { product_id: null, product_title: null, net_items_sold: '0', orders: '0', total_sales: '0' },
    ],
  ],
  [/new_or_returning/, [{ new_or_returning_customer: 'New', customers: '2', orders: '2', total_sales: '3912' }]],
  [/discount_code/, [{ discount_code: null, orders: '2', total_sales: '3912' }]],
  [/shipping_region/, [{ shipping_region: 'Rajasthan', orders: '2', total_sales: '3912' }]],
];
const variant = (id: number, title: string, sku: string | null, quantity: number, product: [number, string], tracked = true) => ({
  id: `gid://shopify/ProductVariant/${id}`,
  title,
  sku,
  inventoryQuantity: quantity,
  inventoryItem: { tracked },
  product: { id: `gid://shopify/Product/${product[0]}`, title: product[1] },
});
const SERUM = variant(2, '30 ml', null, 4, [11, 'Serum']);
/** The first page of all low stock does not hold the serum, like in a store with many sold-out items. */
const STOCK = [variant(1, 'Default Title', 'A', 0, [12, 'Cream']), variant(3, 'Gift', 'C', 0, [13, 'Gift wrap'], false)];

let refuse: (query: string) => { status: number; body: unknown } | null;

beforeEach(() => {
  refuse = () => null;
  fetchPublicUrl.mockReset();
  fetchPublicUrl.mockImplementation(async (_url: string, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body) as { query: string; variables: { q?: string; query?: string } };
    const asked = variables.q ?? query;
    const no = refuse(asked);
    if (no) return { response: new Response(JSON.stringify(no.body), { status: no.status }) };
    const data = variables.q
      ? {
          shopifyqlQuery: {
            parseErrors: [],
            tableData: { columns: [], rows: REPORTS.find(([pattern]) => pattern.test(asked))![1] },
          },
        }
      : { productVariants: { nodes: /product_ids:11$/.test(variables.query ?? '') ? [SERUM] : STOCK } };
    return { response: new Response(JSON.stringify({ data }), { status: 200 }) };
  });
});

const read = () => fetchStoreInsights('demo-store.myshopify.com', 'token', '2026-12-26');
const denied = { status: 200, body: { errors: [{ message: 'Access denied', extensions: { code: 'ACCESS_DENIED' } }] } };

describe('fetchStoreInsights', () => {
  it('reads every section for the last 30 days', async () => {
    const insights = await read();
    expect(insights).toMatchObject({ from: '2026-11-27', to: '2026-12-26', errors: {} });
    expect(insights.sales).toMatchObject({ totalSales: 3912, discounts: 978, orders: 2, returningRate: 0.5, previousTotalSales: 2912 });
    expect(insights.products).toEqual([{ name: 'Serum', orders: 2, sales: 1536, units: 2 }]);
    expect(insights.coupons).toEqual([{ name: null, orders: 2, sales: 3912 }]);
    expect(insights.stock.map((r) => [r.product, r.variant, r.selling])).toEqual([
      ['Serum', '30 ml', true],
      ['Cream', null, false],
    ]);
  });

  it('never asks for a customer name, phone, email or address', async () => {
    await read();
    const asked = fetchPublicUrl.mock.calls.map((call) => (call[1] as { body: string }).body).join('\n');
    expect(asked).not.toMatch(/customer_name|customer_email|email|phone|address|firstName|lastName/i);
    expect(asked).not.toMatch(/mutation/i);
  });

  it('keeps the other sections when Shopify refuses one', async () => {
    refuse = (q) => (/FROM sessions/.test(q) ? denied : null);
    const insights = await read();
    expect(insights.funnel).toBeNull();
    expect(insights.errors.funnel).toMatch(/protected customer data/);
    expect(insights.products).toHaveLength(1);
  });

  it('gives up on the rate limit, an ended login and an outage, so the saved numbers stay', async () => {
    refuse = (q) => (/product_title/.test(q) ? { status: 429, body: {} } : null);
    await expect(read()).rejects.toMatchObject({ status: 429 });
    refuse = () => ({ status: 401, body: {} });
    await expect(read()).rejects.toMatchObject({ status: 401 });
    refuse = (q) => (/discount_code/.test(q) ? { status: 503, body: {} } : null);
    await expect(read()).rejects.toMatchObject({ status: 503 });
  });

  it('gives the reason of every section when the app may read nothing', async () => {
    refuse = () => denied;
    expect(Object.keys((await read()).errors)).toHaveLength(7);
  });
});

describe('parsers', () => {
  it('returns nothing for an empty report', () => {
    expect(parseSales(table([]))).toBeNull();
    expect(parseFunnel(table([]))).toBeNull();
    expect(parseRows(table([]), 'product_title')).toEqual([]);
  });

  it('keeps a missing number apart from zero', () => {
    expect(parseFunnel(table([{ sessions: '0' }]))).toMatchObject({ sessions: 0, addedToCart: null, previousSessions: null });
  });

  it('puts what sells first, then what is emptiest, at most 25 rows', () => {
    const many = Array.from({ length: 40 }, (_, i) => variant(i, 'Default Title', null, i % 5, [i, `P${i}`]));
    const rows = parseStock([many[4]!, ...many], ['4']);
    expect(rows).toHaveLength(25);
    expect(rows[0]).toMatchObject({ product: 'P4', selling: true, quantity: 4 });
    expect(rows[1]!.quantity).toBe(0);
    expect(rows.filter((r) => r.product === 'P4')).toHaveLength(1);
  });
});

describe('insightsDue', () => {
  it('is due when never read or some hours old', () => {
    const now = Date.now();
    expect(insightsDue(null, now)).toBe(true);
    expect(insightsDue(new Date(now - 3600_000), now)).toBe(false);
    expect(insightsDue(new Date(now - 6 * 3600_000), now)).toBe(true);
  });
});
