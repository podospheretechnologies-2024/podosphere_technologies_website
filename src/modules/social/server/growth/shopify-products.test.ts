import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./shopify-token', () => ({ resolveStoreToken: vi.fn(async () => 'token') }));
vi.mock('./shopify.client', () => {
  class ShopifyApiError extends Error {
    constructor(
      message: string,
      public status: number
    ) {
      super(message);
    }
  }
  return { ShopifyApiError, shopifyGraphql: vi.fn() };
});

import type { SocialShopifyStore } from '@/generated/prisma/client';
import { canReadProducts, getProduct, listProducts, productSearch } from './shopify-products';
import { ShopifyApiError, shopifyGraphql } from './shopify.client';

const graphql = vi.mocked(shopifyGraphql);
const store = { shopDomain: 'test.myshopify.com', currency: 'INR' } as SocialShopifyStore;
const node = (part: object = {}) => ({
  id: 'gid://shopify/Product/7',
  title: 'Vase',
  status: 'ACTIVE',
  onlineStoreUrl: null,
  publishedAt: null,
  featuredMedia: { preview: { image: { url: 'https://cdn.shopify.com/a.jpg' } } },
  priceRangeV2: { minVariantPrice: { amount: '799.0' }, maxVariantPrice: { amount: '999.0' } },
  variants: {
    pageInfo: { hasNextPage: false },
    nodes: [
      { id: 'v', title: 'S', price: '799.00', compareAtPrice: '0.00', availableForSale: false },
    ],
  },
  ...part,
});

beforeEach(() => graphql.mockReset());

describe('productSearch', () => {
  it('only asks for active products and treats what is typed as words', () => {
    expect(productSearch('')).toBe('status:active');
    expect(productSearch(null)).toBe('status:active');
    expect(productSearch(' Clay  Vase ')).toBe('status:active clay* vase*');
    expect(productSearch('status:draft OR (NOT x)')).toBe(
      'status:active status\\:draft* or* \\(not* x\\)*'
    );
    expect(productSearch('-red "big" * \\')).toBe('status:active red* big* \\\\*');
    expect(productSearch("women's t-shirt")).toBe("status:active women's* t-shirt*");
  });
});

describe('listProducts', () => {
  it('reads a page and says where the next one starts', async () => {
    graphql.mockResolvedValue({
      products: { pageInfo: { hasNextPage: true, endCursor: 'c1' }, nodes: [node()] },
    });
    const page = await listProducts(store, { q: 'vase', cursor: 'c0' });
    expect(graphql.mock.calls[0][3]).toEqual({
      query: 'status:active vase*',
      after: 'c0',
      sort: 'RELEVANCE',
      reverse: false,
    });
    expect(page.nextCursor).toBe('c1');
    expect(page.products[0]).toMatchObject({
      url: null,
      photo: 'https://cdn.shopify.com/a.jpg',
      currency: 'INR',
      available: false,
      minPrice: 799,
      maxPrice: 999,
      variants: [{ price: 799, compareAtPrice: null, available: false }],
    });
  });

  it('says when Shopify is busy, and passes on what else is wrong', async () => {
    graphql.mockRejectedValueOnce(new ShopifyApiError('Throttled', 429));
    await expect(listProducts(store)).rejects.toMatchObject({
      status: 429,
      message: expect.stringMatching(/busy/),
    });
    graphql.mockRejectedValueOnce(new ShopifyApiError('Connect again.', 401));
    await expect(listProducts(store)).rejects.toMatchObject({ status: 502 });
  });
});

it('gives no product that is not active', async () => {
  graphql.mockResolvedValueOnce({ product: node({ status: 'DRAFT' }) });
  expect(await getProduct(store, 'x')).toBeNull();
  graphql.mockResolvedValueOnce({ product: null });
  expect(await getProduct(store, 'x')).toBeNull();
});

it('needs the products permission', () => {
  expect(canReadProducts({ scopes: 'read_orders, read_products' })).toBe(true);
  expect(canReadProducts({ scopes: 'write_products' })).toBe(true);
  expect(canReadProducts({ scopes: 'read_orders' })).toBe(false);
  expect(canReadProducts({ scopes: null })).toBe(false);
});
