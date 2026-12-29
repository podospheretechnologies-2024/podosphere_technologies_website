import type { MoneyPart } from '../lib/money-parts';

/** How an order was matched, from the surest to nothing known. Every order has exactly one. */
export const SALE_MATCHES = [
  'code',
  'last_click',
  'first_click',
  'channel',
  'other',
  'unknown',
] as const;
export type SaleMatch = (typeof SALE_MATCHES)[number];

export const POST_LINK_KINDS = ['post', 'bio', 'dm'] as const;
export type PostLinkKind = (typeof POST_LINK_KINDS)[number];

/** Orders and what they are worth, one amount per currency. */
export interface SalesSum {
  orders: number;
  sales: MoneyPart[];
}

export interface PostSalesChannel {
  integrationId: string;
  name: string;
  provider: string;
  url: string | null;
  /**
   * Orders that are surely this channel's: last clicks on its links, plus the coupon orders when the
   * post went to no other channel. Never more than the post's own total.
   */
  own: SalesSum;
}

export interface PostSalesLink {
  id: string;
  integrationId: string | null;
  kind: PostLinkKind;
  shortUrl: string;
  targetUrl: string;
  clicks: number;
}

export interface PostSalesRow {
  /** `SocialPost.group`: the post on all its channels. */
  postGroup: string;
  title: string;
  /** Null when the post was deleted here or moved to another client. */
  publishedAt: string | null;
  channels: PostSalesChannel[];
  /** Openings of the post's short links so far; null when it has none that count them. */
  clicks: number | null;
  /** Coupon and last-click orders together. */
  total: SalesSum;
  code: SalesSum;
  lastClick: SalesSum;
  /** Came from the post first but bought on a later visit. Not in `total`. */
  earlierClick: SalesSum;
  codes: { id: string; code: string }[];
  links: PostSalesLink[];
}

export interface PostSalesSummary {
  from: string;
  to: string;
  /** Orders of the period without test and cancelled ones, and how many Shopify gave a visit for. */
  coverage: { orders: number; known: number; cancelled: number };
  totals: Record<SaleMatch, SalesSum>;
  /** `totals.channel` per platform. */
  channels: (SalesSum & { channel: string })[];
  posts: PostSalesRow[];
}

/** "capped": not even all of the newest orders fitted in one check; the next goes on from there. */
export type PostSalesState = 'ok' | 'codes_only' | 'refused' | 'capped';

export interface PostSalesPanel {
  store: {
    connected: boolean;
    name: string | null;
    url: string | null;
    /** Links in posts are swapped for tracked ones when they are published. */
    linkTracking: boolean;
    /** What a tracked link looks like to followers. */
    sampleLink: string;
  };
  sync: {
    /** The newest orders are in, up to those that changed at this moment. Null before the first check. */
    syncedAt: string | null;
    /** Older orders changed since then are still to be read (again): the numbers may not be complete. */
    unreadSince: string | null;
    state: PostSalesState | null;
    error: string | null;
  };
  summary: PostSalesSummary | null;
  canEdit: boolean;
  canApprove: boolean;
}
