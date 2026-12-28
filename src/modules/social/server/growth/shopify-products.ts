import 'server-only';
import type { SocialShopifyStore } from '@/generated/prisma/client';
import { HttpError } from '@/shared/server/http-error';
import { hasShopifyScope } from '../../config/shopify-scopes';
import type { ShopProduct, ShopVariant } from '../../types/product-post';
import { ShopifyApiError, shopifyGraphql } from './shopify.client';
import { resolveStoreToken } from './shopify-token';

/** Products of a client's store, for anything that lets a person pick one. Read-only (read_products). */
const PAGE_SIZE = 24;
const VARIANTS = 20;

const PRODUCT_FIELDS = `
  id title onlineStoreUrl publishedAt status
  featuredMedia { preview { image { url } } }
  priceRangeV2 { minVariantPrice { amount } maxVariantPrice { amount } }`;
const VARIANT_FIELDS = 'id title price compareAtPrice availableForSale';

const LIST_QUERY = `query Products($query: String!, $after: String, $sort: ProductSortKeys!, $reverse: Boolean!) {
  products(first: ${PAGE_SIZE}, after: $after, query: $query, sortKey: $sort, reverse: $reverse) {
    pageInfo { hasNextPage endCursor }
    nodes {${PRODUCT_FIELDS}
      variants(first: ${VARIANTS}) { pageInfo { hasNextPage } nodes { ${VARIANT_FIELDS} } }
    }
  }
}`;

// Photos of the variants would make the list query too expensive for Shopify's limit.
const ONE_QUERY = `query Product($id: ID!) {
  product(id: $id) {${PRODUCT_FIELDS}
    variants(first: ${VARIANTS}) {
      pageInfo { hasNextPage }
      nodes { ${VARIANT_FIELDS} media(first: 1) { nodes { preview { image { url } } } } }
    }
  }
}`;

type Preview = { preview: { image: { url: string } | null } | null };

interface ProductNode {
  id: string;
  title: string;
  onlineStoreUrl: string | null;
  publishedAt: string | null;
  status: string;
  featuredMedia: Preview | null;
  priceRangeV2: { minVariantPrice: { amount: string }; maxVariantPrice: { amount: string } };
  variants: {
    pageInfo: { hasNextPage: boolean };
    nodes: {
      id: string;
      title: string;
      price: string;
      compareAtPrice: string | null;
      availableForSale: boolean;
      media?: { nodes: Preview[] };
    }[];
  };
}

const amount = (value: string | null | undefined): number => {
  const parsed = Number.parseFloat(value ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
};

function toProduct(node: ProductNode, currency: string): ShopProduct {
  const variants: ShopVariant[] = node.variants.nodes.map((variant) => ({
    id: variant.id,
    title: variant.title,
    price: amount(variant.price),
    compareAtPrice: amount(variant.compareAtPrice) || null,
    available: variant.availableForSale,
    photo: variant.media?.nodes[0]?.preview?.image?.url ?? null,
  }));
  const moreVariants = node.variants.pageInfo.hasNextPage;
  return {
    id: node.id,
    title: node.title,
    url: node.onlineStoreUrl,
    photo: node.featuredMedia?.preview?.image?.url ?? null,
    currency,
    publishedAt: node.publishedAt,
    // The variants after the first ones are not read, so they get the benefit of the doubt.
    available: moreVariants || variants.some((variant) => variant.available),
    minPrice: amount(node.priceRangeV2.minVariantPrice.amount),
    maxPrice: amount(node.priceRangeV2.maxVariantPrice.amount),
    variants,
    moreVariants,
  };
}

/**
 * What a person typed as a Shopify search: every word as the start of a word. Signs with a meaning
 * in the search language are escaped, and small letters keep AND, OR and NOT ordinary words.
 */
export function productSearch(typed: string | null | undefined): string {
  const words = (typed ?? '')
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/^[-'"*]+|["*]+/g, '').replace(/[\\:()]/g, '\\$&'))
    .filter(Boolean)
    .map((word) => `${word}*`);
  return ['status:active', ...words].join(' ');
}

export function canReadProducts(store: Pick<SocialShopifyStore, 'scopes'>): boolean {
  const granted = (store.scopes ?? '').split(',').map((scope) => scope.trim());
  return hasShopifyScope(granted, 'read_products');
}

async function ask<T>(
  store: SocialShopifyStore,
  query: string,
  variables: Record<string, unknown>
): Promise<T> {
  try {
    return await shopifyGraphql<T>(
      store.shopDomain,
      await resolveStoreToken(store),
      query,
      variables
    );
  } catch (error) {
    if (!(error instanceof ShopifyApiError)) throw error;
    if (error.status === 429) {
      throw new HttpError(429, 'Shopify is busy. Wait a moment and try again.');
    }
    throw new HttpError(502, error.message);
  }
}

/** One page of active products: the newest first, or the best match of a search. */
export async function listProducts(
  store: SocialShopifyStore,
  { q, cursor }: { q?: string | null; cursor?: string | null } = {}
): Promise<{ products: ShopProduct[]; nextCursor: string | null }> {
  const searching = Boolean(q?.trim());
  const { products } = await ask<{
    products: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: ProductNode[];
    };
  }>(store, LIST_QUERY, {
    query: productSearch(q),
    after: cursor || null,
    sort: searching ? 'RELEVANCE' : 'CREATED_AT',
    reverse: !searching,
  });
  return {
    products: products.nodes.map((node) => toProduct(node, store.currency)),
    nextCursor: products.pageInfo.hasNextPage ? products.pageInfo.endCursor : null,
  };
}

/** One active product with the photos of its variants, or null when the store has none by this id. */
export async function getProduct(
  store: SocialShopifyStore,
  id: string
): Promise<ShopProduct | null> {
  const { product } = await ask<{ product: ProductNode | null }>(store, ONE_QUERY, { id });
  return product?.status === 'ACTIVE' ? toProduct(product, store.currency) : null;
}
