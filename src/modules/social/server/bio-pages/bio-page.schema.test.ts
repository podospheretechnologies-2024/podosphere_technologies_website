import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { bioLookSchema, saveBioPageSchema } from './bio-page.schema';

const look = {
  background: '#FFFFFF',
  button: '#17423B',
  buttonStyle: 'pill',
  font: 'jakarta',
  logoUrl: '/api/social/media/files/2026/12/logo.png',
  coverUrl: 'https://cdn.shopify.com/cover.jpg',
  socials: [{ network: 'instagram', url: 'https://instagram.com/x' }],
};
const productId = 'gid://shopify/Product/1';
const page = (part: object) => saveBioPageSchema.safeParse({ title: 'T', ...part }).success;

describe('look', () => {
  it('takes a complete look and leaves an old request alone', () => {
    expect(bioLookSchema.parse(look)).toEqual(look);
    const old = saveBioPageSchema.parse({ title: 'T', theme: 'dark' });
    for (const key of ['look', 'layout', 'noindex', 'items']) expect(old).not.toHaveProperty(key);
  });

  it.each([
    ['colour name', { background: 'red' }],
    ['short colour', { background: '#FFF' }],
    ['style in a colour', { button: '#FFFFFF;background:url(//x)' }],
    ['unknown font', { font: 'Comic Sans' }],
    ['unknown button', { buttonStyle: 'blink' }],
    ['picture on another host', { coverUrl: 'https://evil.example/a.jpg' }],
    ['picture over http', { logoUrl: 'http://cdn.shopify.com/a.jpg' }],
    ['script as a picture', { logoUrl: 'javascript:alert(1)' }],
    ['private file', { logoUrl: '/api/social/media/files/.private/a.png' }],
    ['unknown network', { socials: [{ network: 'orkut', url: 'https://x.example' }] }],
    ['social link over http', { socials: [{ network: 'x', url: 'http://x.com/a' }] }],
    ['script as a link', { socials: [{ network: 'x', url: 'javascript:alert(1)' }] }],
    ['too many links', { socials: Array(7).fill(look.socials[0]) }],
  ])('refuses: %s', (_, part) => {
    expect(bioLookSchema.safeParse({ ...look, ...part }).success).toBe(false);
  });
});

describe('items', () => {
  const post = { kind: 'post', postGroup: 'g1' };

  it('drops name, price and picture that a browser sends', () => {
    const { items } = saveBioPageSchema.parse({
      title: 'T',
      items: [
        { kind: 'product', productId, title: 'Free', price: 1, imageUrl: 'https://e.example' },
      ],
    });
    expect(items).toEqual([{ kind: 'product', productId }]);
  });

  it.each([
    ['product', [{ kind: 'product', productId }], true],
    [
      'same product, two variants',
      [
        { kind: 'product', productId, variantId: 'gid://shopify/ProductVariant/1' },
        { kind: 'product', productId, variantId: 'gid://shopify/ProductVariant/2' },
      ],
      true,
    ],
    [
      'same product twice',
      [
        { kind: 'product', productId },
        { kind: 'product', productId },
      ],
      false,
    ],
    ['made-up product id', [{ kind: 'product', productId: '1 OR 1=1' }], false],
    ['post with a product', [{ ...post, productId }], true],
    ['post with a link', [{ ...post, url: 'https://shop.example' }], true],
    ['post without a target', [post], false],
    ['post over http', [{ ...post, url: 'http://shop.example' }], false],
    ['post to a script', [{ ...post, url: 'javascript:alert(1)' }], false],
    [
      'same post twice',
      [
        { ...post, productId },
        { ...post, productId },
      ],
      false,
    ],
    [
      '13 products',
      Array.from({ length: 13 }, (_, n) => ({
        kind: 'product',
        productId: `gid://shopify/Product/${n}`,
      })),
      false,
    ],
    ['unknown kind', [{ kind: 'html', html: '<b>' }], false],
  ])('%s', (_, items, ok) => expect(page({ items })).toBe(ok));
});
