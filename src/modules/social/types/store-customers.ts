/**
 * What customers bought in the store, read live from Shopify when the page opens and never saved.
 * Names are a first name and an initial. No phone, email, address or note text is ever in here.
 */

export interface StoreOrderItem {
  title: string;
  variant: string | null;
  quantity: number;
  giftCard: boolean;
  /** Given free inside an order that was paid for. */
  free: boolean;
  /** Returned, or taken off the order. */
  removed: boolean;
}

export interface StoreOrder {
  name: string;
  createdAt: string;
  cancelled: boolean;
  total: number;
  /** Shopify's own words, for example PAID or PENDING. */
  payment: string | null;
  delivery: string;
  codes: string[];
  /** Null for an order without a customer. `orders` counts all orders ever, this one included. */
  customer: { name: string | null; orders: number; tier: string | null } | null;
  items: StoreOrderItem[];
  paidWithGiftCard: boolean;
  /** The buyer asked for gift wrapping or left a gift message. */
  giftWrapOrNote: boolean;
}

export interface RepeatCustomer {
  id: string;
  name: string | null;
  orders: number;
  spent: number;
  tier: string | null;
}

export interface StoreGifts {
  /** Orders with a free gift, and which gifts they were. */
  freeGiftOrders: number;
  freeGifts: { title: string; orders: number }[];
  giftCardOrders: number;
  paidWithGiftCard: number;
  wrapOrNote: number;
}

export interface StoreCustomers {
  /** False when the user may not see customers' names; every name is null then. */
  namesVisible: boolean;
  days: number;
  /** Orders read for the lists below, without cancelled and test orders. */
  ordersRead: number;
  /** True when the store had more orders in these days than we read. */
  capped: boolean;
  orders: StoreOrder[];
  together: { products: [string, string]; orders: number }[];
  gifts: StoreGifts;
  repeat: { total: number; top: RepeatCustomer[] };
  /** Why a part is empty, when Shopify refused it. */
  errors: { orders?: string; repeat?: string };
}
