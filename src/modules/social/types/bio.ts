import type { BioBlock, BioButtonStyle, BioFont, BioItemKind, BioNetwork } from '../config/bio';

export interface BioLinkItem {
  id: string;
  label: string;
  url: string;
  clicks: number;
}

export interface BioSocial {
  network: BioNetwork;
  url: string;
}

/** The client's own look. A page without one keeps its theme. */
export interface BioLook {
  background: string;
  /** Buttons and the discount label. Every text colour follows from these two. */
  button: string;
  buttonStyle: BioButtonStyle;
  font: BioFont;
  logoUrl: string | null;
  coverUrl: string | null;
  socials: BioSocial[];
}

/** What the shop said about a product at `priceCheckedAt`. */
export interface BioItemFacts {
  title: string;
  /** Photo of the product; null for a tile without one. */
  imageUrl: string | null;
  price: number | null;
  /** Other variants cost more: "From ₹799". */
  priceFrom: boolean;
  compareAtPrice: number | null;
  currency: string | null;
  /** In stock. */
  available: boolean;
  /** The shop still sells it. */
  active: boolean;
  priceCheckedAt: string | null;
}

/** A product card or a "Shop the post" tile, for the people who edit the page. */
export interface BioShopItem extends BioItemFacts {
  id: string;
  kind: BioItemKind;
  productId: string | null;
  variantId: string | null;
  postGroup: string | null;
  /** The post's own picture; null for a video. `pictureOf` says what is shown. */
  postImageUrl: string | null;
  /** Picture that somebody chose for a tile. */
  coverUrl: string | null;
  targetUrl: string;
  clicks: number;
}

/** What the page says about a price; "ask" is "See price", when nobody confirmed it lately. */
export type ShownPrice =
  | {
      state: 'price';
      price: string;
      from: boolean;
      oldPrice: string | null;
      percent: number | null;
      soldOut: boolean;
    }
  | { state: 'ask' };

export interface BioPageItem {
  id: string;
  slug: string;
  title: string;
  headline: string | null;
  avatarUrl: string | null;
  theme: string;
  published: boolean;
  views: number;
  links: BioLinkItem[];
  look: BioLook | null;
  layout: BioBlock[];
  noindex: boolean;
  items: BioShopItem[];
  createdAt: string;
}

export interface SaveBioLinkInput {
  /** Present when editing an existing link (preserves its click count). */
  id?: string;
  label: string;
  url: string;
}

/** Only says which product or post; the server reads name, picture and price itself. */
export type SaveBioItemInput =
  | { kind: 'product'; id?: string; productId: string; variantId?: string | null }
  | {
      kind: 'post';
      id?: string;
      postGroup: string;
      productId?: string | null;
      variantId?: string | null;
      /** Where a tile without a product goes. */
      url?: string | null;
      /** Own picture of the tile, from the media library. */
      coverUrl?: string | null;
    };

export interface SaveBioPageInput {
  slug?: string;
  title: string;
  headline?: string | null;
  avatarUrl?: string | null;
  theme: string;
  published: boolean;
  links: SaveBioLinkInput[];
  /** These four stay as they are when they are left out. */
  look?: BioLook | null;
  layout?: BioBlock[];
  noindex?: boolean;
  items?: SaveBioItemInput[];
}

export interface PublicBioItem {
  id: string;
  kind: BioItemKind;
  title: string;
  imageUrl: string | null;
  /** Null when there is no product behind a tile. */
  price: ShownPrice | null;
}

/** Shape rendered by the public /b/[slug] page. Addresses of links and items are never in it. */
export interface PublicBioPage {
  title: string;
  headline: string | null;
  avatarUrl: string | null;
  theme: string;
  links: { id: string; label: string }[];
  look: BioLook | null;
  layout: BioBlock[];
  noindex: boolean;
  /** Has products or posts, also when the shop sells none of them right now. */
  sells: boolean;
  items: PublicBioItem[];
}

export type GridPostState = 'published' | 'scheduled' | 'planned' | 'change' | 'failed';

/** A post as the Instagram profile grid shows it. */
export interface GridPost {
  id: string;
  group: string;
  state: GridPostState;
  date: string;
  imageUrl: string | null;
  /** For a video without a cover picture: its first frame is shown. */
  videoUrl: string | null;
  isReel: boolean;
  isCarousel: boolean;
  /** First words of the caption. */
  text: string | null;
}

export interface InstagramGrid {
  channel: { id: string; name: string; username: string | null; picture: string | null };
  posts: GridPost[];
}
