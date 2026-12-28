import type { CaptionLanguage, PictureFormat } from '../config/product-post';

export interface ShopVariant {
  id: string;
  title: string;
  price: number;
  /** The struck-through price of the shop, when it has one. */
  compareAtPrice: number | null;
  available: boolean;
  /** Only read for a single product; the list leaves it out. */
  photo: string | null;
}

/** A product as the shop shows it. Used by product posts and other pickers of shop products. */
export interface ShopProduct {
  id: string;
  title: string;
  /** Address in the online store; null when it is not published there. */
  url: string | null;
  photo: string | null;
  currency: string;
  publishedAt: string | null;
  available: boolean;
  /** Lowest and highest price over all variants, also the ones that are not in `variants`. */
  minPrice: number;
  maxPrice: number;
  /** The first ones; see `moreVariants`. */
  variants: ShopVariant[];
  moreVariants: boolean;
}

export type ShopProductsResponse =
  | { state: 'no-store' | 'no-permission' }
  | {
      state: 'ok';
      products: ShopProduct[];
      nextCursor: string | null;
      /** Caption language of the client's brand kit. */
      language: CaptionLanguage;
      /** The brand kit has a logo and a main colour. */
      brandReady: boolean;
    };

/** An open draft or scheduled post that already shows a picture of the product. */
export interface ProductDuplicate {
  productId: string;
  name: string;
  state: 'draft' | 'queue';
  /** When that post is planned. */
  date: string;
}

/** Extra fields of a save that is refused, for the screen to put right. */
export interface SaveProductPostProblem {
  duplicates?: ProductDuplicate[];
  /** The picked products as the shop has them now. */
  products?: ShopProduct[];
}

export interface SavedProductDraft {
  group: string;
  format: PictureFormat;
  /** Names of its channels. */
  channels: string[];
  pictures: number;
  date: string;
}

export interface SaveProductPostResult {
  drafts: SavedProductDraft[];
  /** What a person should look at in the drafts. */
  warnings: string[];
}
