import { describe, expect, it } from 'vitest';
import type { ShopProduct, ShopVariant } from '../types/product-post';
import { formatPrice, layoutProblem, percentOff, productAlt, productCard } from './product-card';

const NOW = Date.parse('2026-12-28T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const variant = (price: number, compareAtPrice: number | null = null, available = true) => ({
  id: `gid://shopify/ProductVariant/${price}`,
  title: `Size ${price}`,
  price,
  compareAtPrice,
  available,
  photo: null,
});

const productOf = (variants: ShopVariant[], part: Partial<ShopProduct> = {}): ShopProduct => ({
  id: 'gid://shopify/Product/1',
  title: ' Clay  vase ',
  url: 'https://shop.example/products/vase',
  photo: null,
  currency: 'INR',
  publishedAt: null,
  available: variants.some((entry) => entry.available),
  minPrice: Math.min(...variants.map((entry) => entry.price)),
  maxPrice: Math.max(...variants.map((entry) => entry.price)),
  variants,
  moreVariants: false,
  ...part,
});

describe('percentOff', () => {
  it.each([
    [75, 100, 25],
    [67, 100, 33],
    // 33.4% and 99.9% are never rounded up.
    [666, 1000, 33],
    [1, 1000, 99],
    [0.71, 1, 29],
    [449, 599, 25],
  ])('%d instead of %d is %d%%', (price, old, percent) => {
    expect(percentOff(price, old)).toBe(percent);
  });

  it('is no discount without a higher old price, or when it is below 1%', () => {
    for (const old of [null, 0, 99, 100, 100.5]) expect(percentOff(100, old)).toBeNull();
    expect(percentOff(0, 100)).toBeNull();
  });
});

describe('formatPrice', () => {
  it('writes the store’s currency the Indian way', () => {
    expect(formatPrice(129999, 'INR')).toBe('₹1,29,999');
    expect(formatPrice(799.5, 'INR')).toBe('₹799.50');
    expect(formatPrice(20, 'USD')).toBe('$20');
    expect(formatPrice(20, '??')).toBe('?? 20');
  });
});

describe('productCard', () => {
  it('says "from" only when the variants cost different amounts', () => {
    expect(productCard(productOf([variant(799), variant(799)]))).toMatchObject({
      name: 'Clay vase',
      price: '₹799',
      from: false,
    });
    const mixed = productOf([variant(999, 1500), variant(799, 1000)]);
    expect(productCard(mixed)).toMatchObject({ price: '₹799', from: true, oldPrice: null });
    expect(productCard(mixed, mixed.variants[1].id)).toMatchObject({
      price: '₹799',
      from: false,
      oldPrice: '₹1,000',
      percent: 20,
    });
  });

  it('leaves out variants that cannot be bought, unless none can', () => {
    const variants = [variant(499, null, false), variant(799)];
    expect(productCard(productOf(variants))).toMatchObject({ price: '₹799', soldOut: false });
    expect(productCard(productOf([variant(499, null, false)]))).toMatchObject({
      price: '₹499',
      soldOut: true,
    });
  });

  it('shows an old price only when it is true of every variant', () => {
    const one = { ...variant(800, 1000), id: 'a' };
    expect(productCard(productOf([one, { ...one, id: 'b', compareAtPrice: null }])).percent).toBe(
      null
    );
    expect(productCard(productOf([one, { ...one, id: 'b', compareAtPrice: 1600 }])).percent).toBe(
      20
    );
  });

  it('trusts the price range when there are more variants than were read', () => {
    const many = productOf([variant(799, 999)], { moreVariants: true, minPrice: 499 });
    expect(productCard(many)).toMatchObject({ price: '₹499', from: true, oldPrice: null });
  });

  it('is new for 30 days', () => {
    const online = (days: number) =>
      productCard(
        productOf([variant(1)], { publishedAt: new Date(NOW - days * DAY).toISOString() }),
        null,
        NOW
      ).isNew;
    expect([online(0), online(30), online(31), online(-1)]).toEqual([true, true, false, false]);
    expect(productCard(productOf([variant(1)]), null, NOW).isNew).toBe(false);
  });

  it('never prints a price of zero', () => {
    expect(productCard(productOf([variant(0)])).price).toBeNull();
  });
});

describe('layoutProblem', () => {
  const plain = { name: 'Vase', price: '₹1', percent: null, isNew: false, from: false };

  it('keeps an offer without a discount and an old new arrival out', () => {
    expect(layoutProblem('offer', [plain])).toMatch(/compare at/);
    expect(layoutProblem('offer', [{ ...plain, from: true }])).toMatch(/Choose one variant/);
    expect(layoutProblem('offer', [{ ...plain, percent: 5 }, plain])).toMatch(/^Vase has/);
    expect(layoutProblem('offer', [{ ...plain, percent: 5 }])).toBeNull();
    expect(layoutProblem('new-arrival', [plain])).toMatch(/30 days/);
    expect(layoutProblem('new-arrival', [{ ...plain, isNew: true }])).toBeNull();
    expect(layoutProblem('price-card', [{ ...plain, price: null }])).toMatch(/no price/);
    expect(layoutProblem('clean', [{ ...plain, price: null }])).toBeNull();
  });
});

it('describes the picture with name and price', () => {
  expect(productAlt({ name: 'Vase', price: '₹799', from: false })).toBe('Vase, ₹799');
  expect(productAlt({ name: 'Vase', price: '₹799', from: true })).toBe('Vase, from ₹799');
  expect(productAlt({ name: 'Vase', price: null, from: false })).toBe('Vase');
});
