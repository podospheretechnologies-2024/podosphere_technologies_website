/** Store insights for the last 30 days: totals only, never a customer's name, phone or address. */

export interface InsightSales {
  totalSales: number | null;
  discounts: number | null;
  returns: number | null;
  orders: number | null;
  averageOrder: number | null;
  /** 0 to 1. */
  returningRate: number | null;
  previousTotalSales: number | null;
  previousOrders: number | null;
}

export interface InsightFunnel {
  sessions: number | null;
  addedToCart: number | null;
  reachedCheckout: number | null;
  purchased: number | null;
  /** 0 to 1. */
  conversionRate: number | null;
  previousSessions: number | null;
  previousConversionRate: number | null;
}

/** One row of a ranking. `name` is null when Shopify has none (orders without a code, for example). */
export interface InsightRow {
  name: string | null;
  orders: number;
  sales: number;
  units?: number;
  customers?: number;
}

export interface InsightStockRow {
  product: string;
  variant: string | null;
  sku: string | null;
  quantity: number;
  /** Among the products that sold most in the period. */
  selling: boolean;
}

export type InsightSection = 'sales' | 'funnel' | 'products' | 'customers' | 'coupons' | 'regions' | 'stock';

export interface StoreInsights {
  from: string;
  to: string;
  sales: InsightSales | null;
  funnel: InsightFunnel | null;
  products: InsightRow[];
  customers: InsightRow[];
  coupons: InsightRow[];
  regions: InsightRow[];
  stock: InsightStockRow[];
  /** Why a section is empty, when Shopify refused it. */
  errors: Partial<Record<InsightSection, string>>;
}
