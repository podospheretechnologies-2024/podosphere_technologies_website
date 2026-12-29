import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BioPageItem, BioShopItem, InstagramGrid } from '../../types/bio';
import type { PostListItem } from '../../types/post';
import type { ShopProduct } from '../../types/product-post';

const app = vi.hoisted(() => ({
  shop: {} as object,
  posts: {} as object,
  channels: [] as object[],
  grid: {} as object,
}));
vi.mock('../growth/product-post/use-shop-products', () => ({ useShopProducts: () => app.shop }));
vi.mock('../../hooks/use-posts', () => ({ usePostsList: () => app.posts }));
vi.mock('../../hooks/use-channels', () => ({
  useChannels: () => ({ data: { channels: app.channels } }),
}));
vi.mock('../../hooks/use-instagram-grid', () => ({ useInstagramGrid: () => app.grid }));
vi.mock('../../hooks/use-client-scope', () => ({
  useClientScope: () => ({ clients: [{ id: 'c1' }], scopeKey: 'c1' }),
  useClientScopeKey: () => 'c1',
}));

import { pictureOf } from '../../lib/bio-items';
import {
  dropIndex,
  hasChanges,
  moveItem,
  postItem,
  productItem,
  saveProblem,
  toDraft,
  toInput,
  toPreview,
  withoutProduct,
  withProduct,
} from './editor/bio-draft';
import { BioPageEditor, type EditorSection } from './editor/bio-page-editor';
import { lookFromKit } from './editor/look-section';
import { VariantSelect } from './editor/item-row';
import { PickPostsBody, postsToPick } from './editor/pick-posts';
import { PickProductsBody } from './editor/pick-products';
import { InstagramGridPreview } from './grid/instagram-grid-preview';

const NOW = Date.now();
const item: BioShopItem = {
  id: 'i1',
  kind: 'product',
  productId: 'gid://shopify/Product/1',
  variantId: null,
  postGroup: null,
  postImageUrl: null,
  coverUrl: null,
  targetUrl: 'https://shop.example/vase',
  clicks: 12,
  title: 'Clay vase',
  imageUrl: null,
  price: 799,
  priceFrom: false,
  compareAtPrice: null,
  currency: 'INR',
  available: true,
  active: true,
  priceCheckedAt: new Date(NOW).toISOString(),
};
const page: BioPageItem = {
  id: 'p1',
  slug: 'rang',
  title: 'Rang',
  headline: null,
  avatarUrl: null,
  theme: 'light',
  published: true,
  views: 3,
  links: [{ id: 'l1', label: 'Site', url: 'https://site.example', clicks: 4 }],
  look: null,
  layout: ['shop', 'posts', 'links'],
  noindex: true,
  items: [item],
  createdAt: '',
};
const product: ShopProduct = {
  id: 'gid://shopify/Product/2',
  title: 'Lamp',
  url: 'https://shop.example/lamp',
  photo: 'https://cdn.shopify.com/lamp.jpg',
  currency: 'INR',
  publishedAt: null,
  available: true,
  minPrice: 500,
  maxPrice: 700,
  moreVariants: false,
  variants: [
    {
      id: 'gid://shopify/ProductVariant/1',
      title: 'S',
      price: 500,
      compareAtPrice: null,
      available: true,
      photo: null,
    },
    {
      id: 'gid://shopify/ProductVariant/2',
      title: 'L',
      price: 700,
      compareAtPrice: null,
      available: true,
      photo: null,
    },
  ],
};
const POST_PICTURE = '/api/social/media/files/a.jpg';
const REEL = [{ id: 'v', url: '/api/social/media/files/v.mp4', type: 'video' }];
const post = (group: string, media: object[] = [{ id: 'm', url: POST_PICTURE, type: 'image' }]) =>
  ({ id: group, group, content: `Post ${group}`, media, channel: { name: 'IG' } }) as PostListItem;
const noop = () => {};
const html = (element: ReactElement) => renderToStaticMarkup(element);
const editor = (startSection: EditorSection, part: object = {}) =>
  html(
    createElement(BioPageEditor, {
      page,
      canEdit: true,
      oneClient: true,
      otherClient: false,
      onClose: noop,
      onChanged: noop,
      startSection,
      ...part,
    })
  );

beforeEach(() => {
  app.shop = {
    state: 'ok',
    products: [product],
    hasMore: false,
    isLoading: false,
    error: null,
    loadMore: noop,
    retry: noop,
  };
  app.posts = { data: { total: 1, pages: 1, results: [post('a')] }, mutate: noop };
  app.channels = [{ id: 'ig', name: 'rang.ig', providerIdentifier: 'instagram' }];
  app.grid = {};
});

describe('the draft', () => {
  const draft = toDraft(page);

  it('is unchanged after opening, and sends only which product it is', () => {
    expect(hasChanges(draft, toDraft(page))).toBe(false);
    expect(hasChanges({ ...draft, title: 'Other' }, draft)).toBe(true);
    expect(hasChanges({ ...draft, items: [] }, draft)).toBe(true);
    expect(toInput(draft)).toMatchObject({ look: null, noindex: true });
    expect(toInput(draft).items).toEqual([
      { kind: 'product', id: 'i1', productId: item.productId, variantId: null },
    ]);
  });

  it('wants a product or a link for each post', () => {
    const open = postItem(post('a'), 'k1');
    expect(saveProblem({ ...draft, items: [open] })).toMatch(/One post has no product/);
    expect(saveProblem({ ...draft, items: [{ ...open, url: 'https://x.example' }] })).toBeNull();
    const sold = withProduct(open, product, null, NOW);
    expect(saveProblem({ ...draft, items: [sold] })).toBeNull();
    // The picture stays the one of the post, the name is the product's.
    expect(sold).toMatchObject({
      kind: 'post',
      postGroup: 'a',
      postImageUrl: POST_PICTURE,
      title: 'Lamp',
    });
    expect(pictureOf(sold)).toBe(POST_PICTURE);
    expect(withoutProduct(sold)).toMatchObject({
      productId: null,
      postImageUrl: POST_PICTURE,
      title: 'Post a',
    });
  });

  it('shows the photo of the new product when a saved reel gets another one', () => {
    const reel: BioShopItem = {
      ...item,
      kind: 'post',
      postGroup: 'r',
      imageUrl: 'https://cdn.shopify.com/vase.jpg',
    };
    const [saved] = toDraft({ ...page, items: [reel] }).items;
    expect(pictureOf(saved)).toMatch(/vase/);
    expect(pictureOf(withProduct(saved, product, null, NOW))).toMatch(/lamp/);
    expect(pictureOf(withoutProduct(saved))).toBeNull();
    const covered = { ...saved, coverUrl: POST_PICTURE };
    expect(pictureOf(withProduct(covered, product, null, NOW))).toBe(POST_PICTURE);
    expect(toInput({ ...draft, items: [covered] }).items).toMatchObject([
      { kind: 'post', id: 'i1', coverUrl: POST_PICTURE },
    ]);
  });

  it('shows the page as visitors will see it, before saving', () => {
    const lamp = productItem(product, null, NOW, 'k2');
    const preview = toPreview({ ...draft, items: [lamp, ...draft.items] }, NOW);
    expect(preview.items).toMatchObject([
      { id: 'k2', title: 'Lamp', price: { price: '₹500', from: true } },
      { id: 'i1' },
    ]);
    expect(JSON.stringify(preview)).not.toContain('shop.example');
  });

  it('moves rows with the buttons and by dragging', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(dropIndex([10, 30, 50], 35, 0)).toBe(1);
    expect(dropIndex([10, 30, 50], 5, 2)).toBe(0);
    expect(dropIndex([10, 30, 50], 31, 1)).toBe(1);
  });
});

describe('the editor', () => {
  it('has every part and a live preview', () => {
    const out = editor('shop');
    expect(out).toMatch(/Clay vase.*₹799.*12 clicks/);
    expect(out).toMatch(/aria-label="Move Clay vase up"/);
    expect(out).toMatch(/aria-label="Preview".*inert.*href="\/bi\/i1"/);
    expect(editor('links')).toContain('4 clicks');
    expect(editor('posts')).toContain('No posts yet');
    expect(editor('look')).toMatch(/Client’s brand.*Light.*Dark/);
    expect(editor('page')).toMatch(/Order on the page.*Google may show/);
  });

  it('says why visitors do not see a price or a product', () => {
    const items = [
      { ...item, active: false },
      { ...item, id: 'i2', priceCheckedAt: null },
    ];
    const out = editor('shop', { page: { ...page, items } });
    expect(out).toContain('Hidden: not in the store any more');
    expect(out).toContain('Price not confirmed');
  });

  it('offers a cover for a reel, and never leaves its tile empty without a word', () => {
    const tile = (part: Partial<BioShopItem>) => {
      const reel = { ...item, ...part, kind: 'post' as const, postGroup: 'r' };
      return editor('posts', { page: { ...page, items: [reel] } });
    };
    expect(tile({})).toMatch(/no cover, so the tile is empty.*Choose cover/);
    expect(tile({ imageUrl: 'https://cdn.shopify.com/vase.jpg' })).toMatch(
      /the photo of the product is shown.*Choose cover/
    );
    const covered = tile({ coverUrl: POST_PICTURE });
    expect(covered).toMatch(/Change cover.*Remove cover/);
    expect(covered).toContain(`${POST_PICTURE}?w=360`);
    expect(covered).not.toContain('This video has no cover');
    expect(tile({ postImageUrl: POST_PICTURE })).not.toMatch(/>(Choose|Change) cover|video has no/);
    expect(postItem(post('r', REEL), 'k').postImageUrl).toBeNull();
    expect(editor('shop')).toContain('No photo');
  });

  it('lets a saved item have another variant', () => {
    expect(editor('shop')).toContain('Change variant');
    const picked = { ...productItem(product, null, NOW, 'k'), id: 'i1', clicks: 12 };
    const select = html(
      createElement(VariantSelect, { item: picked, canRead: true, onChange: noop })
    );
    expect(select).toMatch(/All variants.*S.*L/);
    const [variant] = product.variants;
    expect(
      toInput({ ...toDraft(page), items: [withProduct(picked, product, variant.id, NOW)] })
    ).toMatchObject({ items: [{ id: 'i1', productId: product.id, variantId: variant.id }] });
  });

  it('has buttons for thumbs, and a place that says where a row went', () => {
    const out = editor('shop');
    expect(out).toMatch(/<button[^>]*Move Clay vase up[^>]*pointer-coarse:size-11/);
    expect(out).toMatch(/<\/ul><p aria-live="polite" class="sr-only">/);
  });

  it('changes nothing without the right, under all clients, or after switching clients', () => {
    const look = editor('shop', { canEdit: false });
    expect(look).toContain('needs the right to make drafts');
    expect(look).toMatch(/<fieldset disabled=""/);
    expect(look).not.toContain('Save page');
    expect(editor('shop', { oneClient: false })).toMatch(
      /disabled="".*Add products.*Pick one client/
    );
    expect(editor('shop', { otherClient: true })).toMatch(/role="alert".*another client/);
  });
});

describe('picking', () => {
  const products = () =>
    html(createElement(PickProductsBody, { max: 3, onClose: noop, onPick: noop }));
  const posts = (taken: string[] = []) =>
    html(createElement(PickPostsBody, { max: 3, taken, onClose: noop, onPick: noop }));

  it('says when there is no store, no permission, or Shopify is busy', () => {
    expect(products()).toMatch(/Lamp.*0 of 3 picked. The numbers are the order on the page/);
    app.shop = { ...app.shop, state: 'no-store', products: [] };
    expect(products()).toMatch(/no Shopify store connected/);
    app.shop = { ...app.shop, state: 'no-permission' };
    expect(products()).toMatch(/read_products/);
    app.shop = {
      ...app.shop,
      state: undefined,
      error: 'Shopify is busy. Wait a moment and try again.',
    };
    expect(products()).toMatch(/role="alert".*Shopify is busy.*Try again/);
  });

  it('offers each published post once, and says when there are none', () => {
    expect(postsToPick([post('a'), post('a'), post('b', [])]).map(({ group }) => group)).toEqual([
      'a',
    ]);
    expect(posts()).toContain('Post a');
    expect(posts(['a'])).toMatch(/disabled="".*On the page/);
    app.posts = { data: { total: 0, pages: 0, results: [] } };
    expect(posts()).toContain('no published posts yet');
    app.posts = { error: new Error('x') };
    expect(posts()).toMatch(/role="alert".*Try again/);
    app.posts = {};
    expect(posts()).toContain('Loading the published posts');
  });

  it('takes colour and logo from the brand kit only when they can be used', () => {
    const start = toDraft(page).look;
    const kit = {
      primary_colour: '#17423b',
      logo_url: 'https://s.example/api/social/media/files/l.png',
    };
    expect(lookFromKit(start, kit, 'https://s.example')).toMatchObject({
      button: '#17423B',
      logoUrl: '/api/social/media/files/l.png',
    });
    const odd = { primary_colour: 'teal', logo_url: 'https://drive.example/logo.png' };
    expect(lookFromKit(start, odd, 'https://s.example')).toEqual(start);
  });
});

describe('the Instagram grid', () => {
  const view = () => html(createElement(InstagramGridPreview));
  const grid = (posts: object[]) =>
    ({
      channel: { id: 'ig', name: 'rang.ig', username: null, picture: null },
      posts,
    }) as InstagramGrid;

  it('opens each post in the calendar and says what is missing', () => {
    const tile = {
      date: '2026-12-29T10:00:00Z',
      videoUrl: null,
      isReel: false,
      isCarousel: false,
      text: 'Diwali',
    };
    app.grid = {
      data: grid([
        { ...tile, id: '1', group: 'g1', state: 'planned', imageUrl: null },
        {
          ...tile,
          id: '2',
          group: 'g2',
          state: 'published',
          imageUrl: '/api/a.jpg',
          isCarousel: true,
        },
        { ...tile, id: '3', group: 'g3', state: 'change', imageUrl: null },
        { ...tile, id: '4', group: 'g4', state: 'failed', imageUrl: null },
      ]),
    };
    const out = view();
    expect(out).toContain('Only posts made in Podo Social are shown.');
    expect(out).toMatch(
      /calendar\?post=g1&amp;client=c1.*Planned.*post=g2&amp;client=c1.*Published/
    );
    expect(out).toMatch(/post=g3.*Change asked.*post=g4.*Failed/);
    expect(out).toContain('1 planned · 0 scheduled · 1 published · 1 change asked · 1 failed');
  });

  it('has words for no channel, no posts, loading and a failure', () => {
    expect(view()).toContain('Loading the grid');
    app.grid = { data: grid([]) };
    expect(view()).toContain('No posts for this channel yet');
    app.grid = { error: new Error('x') };
    expect(view()).toMatch(/role="alert".*Try again/);
    app.channels = [{ id: 'fb', name: 'Page', providerIdentifier: 'facebook' }];
    expect(view()).toContain('No Instagram channel');
  });
});
