import { describe, expect, it } from 'vitest';
import type { ShopProduct, ShopVariant } from '../types/product-post';
import {
  formatPrice,
  layoutProblem,
  percentOff,
  pictureNameProblem,
  pictureTitle,
  productAlt,
  productCard,
  productFactsOf,
  productUrl,
  sameFacts,
} from './product-card';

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

  it('writes the code when the picture font has no sign for the currency', () => {
    expect(formatPrice(12000, 'KRW')).toBe('KRW 12,000');
    expect(formatPrice(499.5, 'PHP')).toBe('PHP 499.50');
    expect(formatPrice(90, 'ILS')).toBe('ILS 90');
    expect(formatPrice(250000, 'VND')).toBe('VND 2,50,000');
  });

  it('keeps the decimals of the currency', () => {
    expect(formatPrice(1.25, 'KWD')).toBe('KWD 1.250');
    expect(formatPrice(12.345, 'BHD')).toBe('BHD 12.345');
    expect(formatPrice(3, 'OMR')).toBe('OMR 3');
    expect(formatPrice(1200, 'JPY')).toBe('JP¥1,200');
    expect(percentOff(1.255, 1.268)).toBe(1);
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

  it('names a chosen variant when others have another price or discount', () => {
    const single = {
      ...variant(899, 1199),
      id: 'gid://shopify/ProductVariant/11',
      title: 'Single',
    };
    const double = {
      ...variant(1499),
      id: 'gid://shopify/ProductVariant/12',
      title: ' King  size',
    };
    const sheet = productOf([single, double], { title: 'Cotton Bedsheet' });
    expect(productCard(sheet, single.id)).toMatchObject({
      name: 'Cotton Bedsheet, Single',
      product: 'Cotton Bedsheet',
      variant: 'Single',
      percent: 25,
      mixed: false,
    });
    expect(productCard(sheet, double.id).name).toBe('Cotton Bedsheet, King size');
    expect(productCard(sheet)).toMatchObject({
      name: 'Cotton Bedsheet',
      mixed: true,
      percent: null,
    });
    // The same price with another discount, or variants that were not read.
    const sale = productOf([variant(899, 1199), { ...variant(899), id: 'b' }]);
    expect(productCard(sale, sale.variants[0].id).variant).toBe('Size 899');
    expect(productCard(sale).percent).toBeNull();
    const many = productOf([variant(899)], { moreVariants: true });
    expect(productCard(many, many.variants[0].id).variant).toBe('Size 899');
    // Nothing to tell apart.
    const same = productOf([variant(899), { ...variant(899), id: 'b' }]);
    expect(productCard(same, 'b').name).toBe('Clay vase');
  });

  it('never says one price or discount for all when a sold out variant has another', () => {
    const gone = productOf([variant(799, 999), variant(999, null, false)]);
    expect(productCard(gone)).toMatchObject({ price: '₹799', from: true, percent: null });
    const half = productOf([variant(799, 999), { ...variant(799, null, false), id: 'b' }]);
    expect(productCard(half)).toMatchObject({ price: '₹799', from: false, percent: null });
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
  const plain = { name: 'Vase', price: '₹1', percent: null, isNew: false, mixed: false };

  it('keeps an offer without a discount and an old new arrival out', () => {
    expect(layoutProblem('offer', [plain])).toMatch(/compare at/);
    expect(layoutProblem('offer', [{ ...plain, mixed: true }])).toMatch(/Choose one variant/);
    expect(layoutProblem('offer', [{ ...plain, percent: 5 }, plain])).toMatch(/^Vase has/);
    expect(layoutProblem('offer', [{ ...plain, percent: 5 }])).toBeNull();
    expect(layoutProblem('new-arrival', [plain])).toMatch(/30 days/);
    expect(layoutProblem('new-arrival', [{ ...plain, isNew: true }])).toBeNull();
    expect(layoutProblem('price-card', [{ ...plain, price: null }])).toMatch(/no price/);
    expect(layoutProblem('clean', [{ ...plain, price: null }])).toBeNull();
  });
});

describe('productUrl', () => {
  it('opens the shop on the chosen variant', () => {
    const vase = productOf([variant(799), variant(999)], {
      url: 'https://shop.example/products/vase?ref=a',
    });
    expect(productUrl(vase, 'gid://shopify/ProductVariant/999')).toBe(
      'https://shop.example/products/vase?ref=a&variant=999'
    );
    expect(productUrl(vase)).toBe(vase.url);
    expect(productUrl(vase, 'gone')).toBe(vase.url);
    expect(productUrl(productOf([variant(799)], { url: null }))).toBe('');
  });
});

it('sees when the shop has another price, discount or variant', () => {
  const vase = productOf([variant(799, 999), variant(1499)]);
  const [{ id }] = vase.variants;
  const facts = productFactsOf(vase, id);
  expect(facts).toEqual({
    price: 799,
    oldPrice: 999,
    from: false,
    percent: 20,
    variant: 'Size 799',
  });
  expect(sameFacts(facts, productFactsOf(vase, id))).toBe(true);
  for (const change of [{ price: 849 }, { compareAtPrice: null }, { title: 'Small' }]) {
    const changed = { ...vase, variants: [{ ...vase.variants[0], ...change }, vase.variants[1]] };
    expect(sameFacts(facts, productFactsOf(changed, id))).toBe(false);
  }
});

describe('the name on the picture', () => {
  const card = (product: string, variantTitle: string | null = null) => ({
    product,
    variant: variantTitle,
  });

  it('is asked for when the font has no letters for the real one', () => {
    for (const fine of ['Clay vase', 'दीया', 'Silk சேலை', '501', '𝐂𝐥𝐚𝐲']) {
      expect(pictureNameProblem(card(fine), '')).toBeNull();
    }
    for (const name of ['பட்டு சேலை', 'રેશમી સાડી 100', 'శారీ', '🎁']) {
      expect(pictureNameProblem(card(name), ' ')).toMatch(/cannot write .*“Name on the picture”/);
      expect(pictureNameProblem(card(name), 'Silk saree')).toBeNull();
      expect(pictureNameProblem(card('Vase'), name)).toMatch(/cannot write/);
    }
    expect(pictureNameProblem(card('Saree', 'சிவப்பு'), null)).toMatch(/with the variant/);
  });

  it('always says the variant, and never twice', () => {
    expect(pictureTitle(card('Vase', 'Small'), null)).toEqual({ name: 'Vase', variant: 'Small' });
    for (const own of ['Pot', 'Pot, small', 'Pot small']) {
      expect(pictureTitle(card('Vase', 'Small'), own)).toEqual({ name: 'Pot', variant: 'Small' });
    }
    expect(pictureTitle(card('சேலை', 'சிவப்பு'), 'Red saree')).toEqual({
      name: 'Red saree',
      variant: null,
    });
  });
});

it('describes the picture with name and price', () => {
  expect(productAlt({ name: 'Vase', price: '₹799', from: false })).toBe('Vase, ₹799');
  expect(productAlt({ name: 'Vase', price: '₹799', from: true })).toBe('Vase, from ₹799');
  expect(productAlt({ name: 'Vase', price: null, from: false })).toBe('Vase');
});
