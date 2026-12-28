import 'server-only';
import type {
  InsightFunnel,
  InsightRow,
  InsightSales,
  InsightSection,
  InsightStockRow,
  StoreInsights,
} from '@/modules/social/types/store-insights';
import { shiftDay } from './growth-metrics';
import { ShopifyApiError, runShopifyql, shopifyGraphql, type ShopifyqlTable } from './shopify.client';

export type { StoreInsights } from '@/modules/social/types/store-insights';

/**
 * What sells, to whom, with which code, where, and what is running out. Read from Shopify's own
 * reports (ShopifyQL, permission read_reports) and the product list (read_products), so the numbers
 * match Shopify Analytics. Only totals are asked for: no customer data is read or saved.
 */

const PERIOD_DAYS = 30;
const RANGE = `SINCE -${PERIOD_DAYS - 1}d UNTIL today`;
const TOP = 10;
/** Products whose stock is always looked at, however many other items are sold out. */
const SELLING_PRODUCTS = 50;
const LOW_STOCK_AT = 5;
const STOCK_ROWS = 25;
const REFRESH_EVERY_MS = 5.5 * 60 * 60 * 1000;

const QUERIES = {
  sales: `FROM sales SHOW total_sales, discounts, returns, orders, average_order_value, returning_customer_rate ${RANGE} COMPARE TO previous_period`,
  funnel: `FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout, conversion_rate ${RANGE} COMPARE TO previous_period`,
  products: `FROM sales SHOW net_items_sold, orders, total_sales GROUP BY product_id, product_title ${RANGE} ORDER BY total_sales DESC LIMIT ${SELLING_PRODUCTS}`,
  customers: `FROM sales SHOW customers, orders, total_sales GROUP BY new_or_returning_customer ${RANGE}`,
  coupons: `FROM sales SHOW orders, total_sales GROUP BY discount_code ${RANGE} ORDER BY orders DESC LIMIT ${TOP}`,
  regions: `FROM sales SHOW orders, total_sales GROUP BY shipping_region ${RANGE} ORDER BY total_sales DESC LIMIT ${TOP}`,
} as const;

const STOCK_QUERY = `query LowStock($query: String!) {
  productVariants(first: 100, query: $query, sortKey: INVENTORY_QUANTITY) {
    nodes { id title sku inventoryQuantity inventoryItem { tracked } product { id title } }
  }
}`;

/** True when the saved insights are missing or some hours old. */
export function insightsDue(savedAt: Date | null, now = Date.now()): boolean {
  return !savedAt || now - savedAt.getTime() > REFRESH_EVERY_MS;
}

function num(row: Record<string, unknown> | undefined, column: string): number | null {
  const value = row?.[column];
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

const before = (column: string) => `comparison_${column}__previous_period`;

export function parseSales(table: ShopifyqlTable): InsightSales | null {
  const row = table.rows[0];
  if (!row) return null;
  // Shopify reports discounts and returns as negative amounts.
  const positive = (column: string) => {
    const value = num(row, column);
    return value === null ? null : Math.abs(value);
  };
  return {
    totalSales: num(row, 'total_sales'),
    discounts: positive('discounts'),
    returns: positive('returns'),
    orders: num(row, 'orders'),
    averageOrder: num(row, 'average_order_value'),
    returningRate: num(row, 'returning_customer_rate'),
    previousTotalSales: num(row, before('total_sales')),
    previousOrders: num(row, before('orders')),
  };
}

export function parseFunnel(table: ShopifyqlTable): InsightFunnel | null {
  const row = table.rows[0];
  if (!row) return null;
  return {
    sessions: num(row, 'sessions'),
    addedToCart: num(row, 'sessions_with_cart_additions'),
    reachedCheckout: num(row, 'sessions_that_reached_checkout'),
    purchased: num(row, 'sessions_that_completed_checkout'),
    conversionRate: num(row, 'conversion_rate'),
    previousSessions: num(row, before('sessions')),
    previousConversionRate: num(row, before('conversion_rate')),
  };
}

export function parseRows(table: ShopifyqlTable, nameColumn: string): InsightRow[] {
  return table.rows
    .map((row) => {
      const name = row[nameColumn];
      const units = num(row, 'net_items_sold');
      const customers = num(row, 'customers');
      return {
        name: typeof name === 'string' && name.trim() ? name.trim() : null,
        orders: num(row, 'orders') ?? 0,
        sales: num(row, 'total_sales') ?? 0,
        ...(units === null ? {} : { units }),
        ...(customers === null ? {} : { customers }),
      };
    })
    .filter((row) => row.orders !== 0 || row.sales !== 0 || Boolean(row.units));
}

interface VariantNode {
  id: string;
  title: string;
  sku: string | null;
  inventoryQuantity: number | null;
  inventoryItem: { tracked: boolean } | null;
  product: { id: string; title: string };
}

/** Low-stock variants, the ones of selling products first, then the emptiest. The lists may overlap. */
export function parseStock(nodes: readonly VariantNode[], sellingProductIds: readonly string[]): InsightStockRow[] {
  const selling = new Set(sellingProductIds.map((id) => `gid://shopify/Product/${id}`));
  return [...new Map(nodes.map((node) => [node.id, node])).values()]
    .filter((node) => node.inventoryItem?.tracked && node.inventoryQuantity !== null)
    .map((node) => ({
      product: node.product.title,
      variant: node.title && node.title !== 'Default Title' ? node.title : null,
      sku: node.sku || null,
      quantity: node.inventoryQuantity!,
      selling: selling.has(node.product.id),
    }))
    .sort((a, b) => Number(b.selling) - Number(a.selling) || a.quantity - b.quantity)
    .slice(0, STOCK_ROWS);
}

/** Shopify's refusal of one part, in words. Anything else (outage, rate limit, ended login) is thrown again. */
export function refusalOf(error: unknown): string {
  if (!(error instanceof ShopifyApiError) || error.status === 401 || error.status === 429 || error.status >= 500) throw error;
  // Other reasons, such as the IP allowlist, already come in words of our own.
  if (/access denied|not approved/i.test(error.message)) {
    return 'Shopify did not allow this. The app needs its permission and protected customer data (name, email, phone, address) switched on.';
  }
  return error.message.slice(0, 300);
}

/**
 * Reads every section one after the other, because Shopify counts these reports per minute. A
 * section Shopify refuses stays empty with its reason. Throws when the saved numbers should stay: the
 * rate limit is reached, the login no longer works, or Shopify could not be reached.
 */
export async function fetchStoreInsights(shopDomain: string, token: string, today: string): Promise<StoreInsights> {
  const errors: StoreInsights['errors'] = {};
  const read = async <T>(section: InsightSection, load: () => Promise<T>, empty: T): Promise<T> => {
    try {
      return await load();
    } catch (error) {
      // Only a refusal is final. After anything else the numbers read earlier are better than none.
      errors[section] = refusalOf(error);
      return empty;
    }
  };
  const report = (section: keyof typeof QUERIES) => runShopifyql(shopDomain, token, QUERIES[section]);

  const sales = await read('sales', async () => parseSales(await report('sales')), null);
  const funnel = await read('funnel', async () => parseFunnel(await report('funnel')), null);
  const sold = await read<ShopifyqlTable>('products', () => report('products'), { columns: [], rows: [] });
  const products = parseRows(sold, 'product_title').filter((row) => row.name);
  const soldIds = sold.rows.flatMap((row) => (/^\d+$/.test(String(row.product_id)) ? [String(row.product_id)] : []));
  const customers = await read('customers', async () => parseRows(await report('customers'), 'new_or_returning_customer'), []);
  const coupons = await read('coupons', async () => parseRows(await report('coupons'), 'discount_code'), []);
  const regions = await read('regions', async () => parseRows(await report('regions'), 'shipping_region'), []);
  const stock = await read(
    'stock',
    async () => {
      const low = async (extra: string) => {
        const data = await shopifyGraphql<{ productVariants: { nodes: VariantNode[] } }>(shopDomain, token, STOCK_QUERY, {
          query: `inventory_quantity:<=${LOW_STOCK_AT} AND product_status:active AND managed:true${extra}`,
        });
        return data.productVariants.nodes;
      };
      const ofSelling = soldIds.length ? await low(` AND product_ids:${soldIds.join(',')}`) : [];
      return parseStock([...ofSelling, ...(await low(''))], soldIds);
    },
    []
  );

  return {
    from: shiftDay(today, -(PERIOD_DAYS - 1)),
    to: today,
    sales,
    funnel,
    products: products.slice(0, TOP),
    customers,
    coupons,
    regions,
    stock,
    errors,
  };
}
