import { describe, expect, it } from 'vitest';
import type { BioShopItem } from '../types/bio';
import type { ShopProduct } from '../types/product-post';
import { imageAtWidth, imageSrcSet, isBioImage, toBioImage } from './bio-image';
import { pictureOf, productSnapshot, publicItems, shownPrice } from './bio-items';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const facts = {
  price: 799,
  priceFrom: false,
  compareAtPrice: null as number | null,
  currency: 'INR' as string | null,
  available: true,
  priceCheckedAt: ago(5) as string | null,
};
const product: ShopProduct = {
  id: 'gid://shopify/Product/1',
  title: 'Clay  vase',
  url: 'https://shop.example/products/vase',
  photo: 'https://cdn.shopify.com/a.jpg?v=1',
  currency: 'INR',
  publishedAt: null,
  available: true,
  minPrice: 799,
  maxPrice: 999,
  moreVariants: false,
  variants: [
    {
      id: 'gid://shopify/ProductVariant/1',
      title: 'S',
      price: 799,
      compareAtPrice: 999,
      available: true,
      photo: null,
    },
    {
      id: 'gid://shopify/ProductVariant/2',
      title: 'L',
      price: 999,
      compareAtPrice: null,
      available: false,
      photo: null,
    },
  ],
};

describe('shownPrice', () => {
  it.each([
    ['fresh', {}, 'price'],
    ['just under two hours', { priceCheckedAt: ago(119) }, 'price'],
    ['two hours', { priceCheckedAt: ago(120) }, 'ask'],
    ['never read', { priceCheckedAt: null }, 'ask'],
    ['unreadable date', { priceCheckedAt: 'soon' }, 'ask'],
    ['no price in the shop', { price: null }, 'ask'],
    ['no currency', { currency: null }, 'ask'],
  ])('%s', (_, part, state) => {
    expect(shownPrice({ ...facts, ...part }, NOW).state).toBe(state);
  });

  it('says sold out only next to a price that is known', () => {
    expect(shownPrice({ ...facts, available: false }, NOW)).toMatchObject({ soldOut: true });
    expect(shownPrice({ ...facts, available: false, priceCheckedAt: ago(999) }, NOW)).toEqual({
      state: 'ask',
    });
  });

  it('drops the discount together with the price', () => {
    const offer = { ...facts, compareAtPrice: 999 };
    expect(shownPrice({ ...offer, priceCheckedAt: ago(119) }, NOW)).toMatchObject({ percent: 20 });
    expect(shownPrice({ ...offer, priceCheckedAt: ago(121) }, NOW)).toEqual({ state: 'ask' });
  });

  it.each([
    ['higher', 999, false, '₹999', 20],
    ['equal', 799, false, null, null],
    ['lower', 500, false, null, null],
    ['none', null, false, null, null],
    ['higher, but variants differ', 999, true, null, null],
  ])('old price %s', (_, compareAtPrice, priceFrom, oldPrice, percent) => {
    expect(shownPrice({ ...facts, compareAtPrice, priceFrom }, NOW)).toEqual({
      state: 'price',
      price: '₹799',
      from: priceFrom,
      oldPrice,
      percent,
      soldOut: false,
    });
  });
});

describe('productSnapshot', () => {
  it('keeps what is true for the product or for the chosen variant', () => {
    expect(productSnapshot(product, null, NOW)).toEqual({
      title: 'Clay vase',
      imageUrl: 'https://cdn.shopify.com/a.jpg?v=1',
      price: 799,
      priceFrom: true,
      compareAtPrice: null,
      currency: 'INR',
      available: true,
      active: true,
      priceCheckedAt: '2026-12-28T12:00:00.000Z',
      targetUrl: 'https://shop.example/products/vase',
    });
    expect(productSnapshot(product, 'gid://shopify/ProductVariant/2', NOW)).toMatchObject({
      title: 'Clay vase, L',
      price: 999,
      priceFrom: false,
      available: false,
      targetUrl: 'https://shop.example/products/vase?variant=2',
    });
  });

  it('takes no picture from another host and hides what cannot be opened', () => {
    const odd = { ...product, photo: 'https://evil.example/a.jpg', url: null };
    expect(productSnapshot(odd, null, NOW)).toMatchObject({ imageUrl: null, active: false });
  });
});

it('gives visitors no address, id of the shop or click count, and no product that is gone', () => {
  const item: BioShopItem = {
    ...facts,
    id: 'i1',
    kind: 'product',
    productId: product.id,
    variantId: null,
    postGroup: null,
    postImageUrl: null,
    coverUrl: null,
    targetUrl: 'https://shop.example/secret',
    clicks: 12,
    title: 'Vase',
    imageUrl: null,
    active: true,
  };
  const link = { ...item, id: 'i3', kind: 'post' as const, productId: null, postGroup: 'g' };
  expect(publicItems([item, { ...item, id: 'i2', active: false }, link], NOW)).toEqual([
    { id: 'i1', kind: 'product', title: 'Vase', imageUrl: null, price: shownPrice(facts, NOW) },
    { id: 'i3', kind: 'post', title: 'Vase', imageUrl: null, price: null },
  ]);
});

it('shows the chosen cover first, then the picture of the post, then the photo of the product', () => {
  const [coverUrl, postImageUrl, imageUrl] = ['cover', 'post', 'product'];
  expect(pictureOf({ coverUrl, postImageUrl, imageUrl })).toBe('cover');
  expect(pictureOf({ coverUrl: null, postImageUrl, imageUrl })).toBe('post');
  expect(pictureOf({ coverUrl: null, postImageUrl: null, imageUrl })).toBe('product');
  expect(pictureOf({ coverUrl: null, postImageUrl: null, imageUrl: null })).toBeNull();
});

describe('pictures', () => {
  it.each([
    ['https://cdn.shopify.com/s/files/1/a.jpg?v=2', true],
    ['/api/social/media/files/2026/12/3f0c.jpg', true],
    ['http://cdn.shopify.com/a.jpg', false],
    ['https://cdn.shopify.com.evil.example/a.jpg', false],
    ['https://user@cdn.shopify.com/a.jpg', false],
    ['https://evil.example/https://cdn.shopify.com/a.jpg', false],
    ['/api/social/media/files/../../../clients', false],
    ['/api/social/media/files/.private/a.jpg', false],
    ['/api/social/posts', false],
    ['//evil.example/a.jpg', false],
    ['javascript:alert(1)', false],
    ['data:image/svg+xml,x', false],
  ])('%s: %s', (url, ok) => expect(isBioImage(url)).toBe(ok));

  it('stores a file of this app without its own address', () => {
    const origin = 'https://social.example.com';
    expect(toBioImage(`${origin}/api/social/media/files/a.png`, origin)).toBe(
      '/api/social/media/files/a.png'
    );
    expect(toBioImage('https://logo.example/a.png', origin)).toBeNull();
    expect(toBioImage('', origin)).toBeNull();
  });

  it('asks Shopify and our own files route for small copies, and leaves other files alone', () => {
    const photo = 'https://cdn.shopify.com/a.jpg?v=1';
    expect(imageAtWidth(photo, 360)).toBe(`${photo}&width=360`);
    expect(imageSrcSet(photo, [240, 360])).toBe(`${photo}&width=240 240w, ${photo}&width=360 360w`);
    const own = '/api/social/media/files/a.png';
    expect(imageAtWidth(own, 160)).toBe(`${own}?w=360`);
    expect(imageAtWidth(own, 5000)).toBe(`${own}?w=1200`);
    // Each width once, however many were asked for.
    expect(imageSrcSet(own, [180, 360, 540])).toBe(`${own}?w=360 360w, ${own}?w=720 720w`);
    const old = 'http://old.example/a.png';
    expect(imageAtWidth(old, 360)).toBe(old);
    expect(imageSrcSet(old, [360])).toBeUndefined();
  });
});
