import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopProduct } from '../../../types/product-post';
import type { ShopProducts } from './use-shop-products';

const page = vi.hoisted(() => ({
  shop: {} as ShopProducts,
  canDraft: true,
  ai: false,
  channels: [] as object[],
}));
vi.mock('./use-shop-products', () => ({ useShopProducts: () => page.shop }));
vi.mock('./use-picture-preview', () => ({
  usePicturePreview: () => ({
    url: null,
    warnings: ['The product photo is small and can look blurry.'],
    error: null,
    isLoading: true,
    retry: () => {},
  }),
}));
vi.mock('../../../hooks/use-channels', () => ({
  useChannels: () => ({ data: { channels: page.channels, providers: [] } }),
}));
vi.mock('../../../hooks/use-ai-status', () => ({
  useAiStatus: () => ({ data: { configured: page.ai } }),
}));
vi.mock('../../../hooks/use-client-rights', () => ({
  usePostRights: () => ({ canDraft: page.canDraft, canPublish: false, canApprove: false }),
}));

import { DuplicateNotice, ProductPostsTab, saveBlocker, SavedDrafts } from './product-posts-tab';
import { CaptionNotice, SoldOutNotice } from './save-notices';

const vase: ShopProduct = {
  id: 'gid://shopify/Product/1',
  title: 'Clay vase',
  url: 'https://shop.example/products/vase',
  photo: null,
  currency: 'INR',
  publishedAt: null,
  available: true,
  minPrice: 799,
  maxPrice: 799,
  moreVariants: false,
  variants: [
    {
      id: 'v1',
      title: 'Default Title',
      price: 799,
      compareAtPrice: null,
      available: true,
      photo: null,
    },
  ],
};
const channel = (id: string, providerIdentifier: string, part: object = {}) => ({
  id,
  name: id,
  picture: null,
  providerIdentifier,
  providerName: providerIdentifier,
  disabled: false,
  refreshNeeded: false,
  inBetweenSteps: false,
  ...part,
});
const shop = (part: Partial<ShopProducts> = {}): ShopProducts => ({
  state: 'ok',
  products: [vase],
  language: 'english',
  brandReady: true,
  hasMore: false,
  isLoading: false,
  error: null,
  loadMore: () => {},
  retry: () => {},
  ...part,
});
const tab = (startWith?: ShopProduct[]) =>
  renderToStaticMarkup(createElement(ProductPostsTab, { startWith }));

beforeEach(() => {
  page.shop = shop();
  page.canDraft = true;
  page.ai = false;
  page.channels = [
    channel('My insta', 'instagram'),
    channel('My page', 'facebook'),
    channel('My pins', 'pinterest'),
  ];
});

describe('ProductPostsTab', () => {
  it('says what is missing before anything can be picked', () => {
    page.shop = shop({ state: 'no-store', products: [] });
    expect(tab()).toMatch(/no Shopify store connected.*tab=settings/);
    page.shop = shop({ state: 'no-permission', products: [] });
    expect(tab()).toContain('read_products');
    page.shop = shop({ state: undefined, products: [], isLoading: true });
    expect(tab()).toContain('Reading the products');
    page.shop = shop({ products: [], error: 'Shopify is busy. Wait a moment and try again.' });
    expect(tab()).toMatch(/role="alert".*Shopify is busy.*Try again/);
  });

  it('starts with the products only', () => {
    const out = tab();
    expect(out).toContain('Clay vase');
    expect(out).toContain('₹799');
    expect(out).not.toContain('Save drafts');
  });

  it('keeps products that nobody can buy apart', () => {
    page.shop = shop({ products: [{ ...vase, url: null }] });
    expect(tab()).toMatch(/disabled="".*Not in the online store/);
    const none = {
      ...vase,
      available: false,
      variants: [{ ...vase.variants[0], available: false }],
    };
    page.shop = shop({ products: [none] });
    expect(tab()).toMatch(/disabled="".*Sold out.*Use anyway/);
  });

  it('shows design, caption and channels once a product is picked', () => {
    const out = tab([vase]);
    expect(out).toMatch(/Offer: This product has no higher/);
    expect(out).toContain('Clay vase\n₹799\n\nTake a closer look on our website.');
    expect(out).toContain('Link in bio.');
    expect(out).toContain('https://shop.example/products/vase');
    expect(out).toContain('Instagram gets a draft of its own');
    // Instagram, Facebook and the pin; a story only when somebody asks for one.
    expect(out).toContain('Makes 3 drafts. Nothing is published.');
    expect(out).toContain('can look blurry');
    expect(out).not.toContain('Improve with AI');
    page.ai = true;
    expect(tab([vase])).toContain('Improve with AI');
  });

  it('has plain buttons that say which one is on', () => {
    const out = tab([vase]);
    expect(out).not.toMatch(/role="radio/);
    expect(out).toMatch(/aria-label="Layout".*aria-pressed="true"[^>]*>Price card/);
    expect(out).toMatch(/aria-label="Look".*aria-pressed="true"[^>]*>Brand colour/);
    expect(out).toMatch(/aria-label="Language".*aria-pressed="true"[^>]*>English/);
  });

  it('asks for a name when the picture cannot show the real one', () => {
    expect(tab([vase])).toContain('Name on the picture (optional)');
    const saree = { ...vase, id: 'gid://shopify/Product/2', title: 'பட்டு சேலை' };
    const out = tab([saree]);
    expect(out).toMatch(/aria-invalid="true".*cannot write “பட்டு சேலை”/);
    expect(out).toContain('பட்டு சேலை\n₹799');
    expect(out).toMatch(/disabled=""[^>]*>Save drafts/);
    expect(out).toContain('Write a name for the picture in step 2 first: பட்டு சேலை.');
    expect(tab([vase, saree])).toMatch(/பட்டு சேலை needs a name for the picture too.*Write it/);
  });

  it('offers "Use anyway" when a product that is picked sells out', () => {
    const gone = {
      ...vase,
      available: false,
      variants: [{ ...vase.variants[0], available: false }],
    };
    page.shop = shop({ products: [gone] });
    const out = tab([gone]);
    expect(out).toMatch(/Sold out in the store:.*Clay vase.*Use anyway.*Take out/);
    expect(out).toMatch(/disabled=""[^>]*>Save drafts/);
  });

  it('only shows the products to somebody who may not draft', () => {
    page.canDraft = false;
    const out = tab([vase]);
    expect(out).toContain('View only');
    expect(out).not.toContain('Save drafts');
  });

  it('says when there is no channel, or none that works', () => {
    page.channels = [];
    expect(tab([vase])).toMatch(/no channel for product posts.*\/channels/);
    page.channels = [channel('My insta', 'instagram', { refreshNeeded: true })];
    const out = tab([vase]);
    expect(out).toContain('Reconnect needed');
    expect(out).toContain('Pick at least one channel.');
  });
});

it('links to the drafts and to the post that is open already', () => {
  const date = '2027-01-05T05:30:00.000Z';
  const saved = renderToStaticMarkup(
    createElement(SavedDrafts, {
      onAgain: () => {},
      result: {
        drafts: [{ group: 'g', format: 'feed', channels: ['My insta'], pictures: 2, date }],
        warnings: ['Name cut'],
      },
    })
  );
  expect(saved).toMatch(/Check the\s+price again before you schedule\./);
  expect(saved).toMatch(/Draft saved.*2 pictures.*calendar\?day=2027-01-05.*Name cut/);
  const notice = renderToStaticMarkup(
    createElement(DuplicateNotice, {
      isSaving: false,
      onConfirm: () => {},
      duplicates: [{ productId: 'p', name: 'Clay vase', state: 'queue', date }],
    })
  );
  expect(notice).toMatch(/Clay vase.*calendar\?day=2027-01-05.*scheduled.*Save anyway/);
});

describe('before a save', () => {
  const ready = {
    channels: 1,
    hasCaption: true,
    couponWrong: false,
    unnamed: [],
    soldOut: [],
    outdated: [],
  };

  it('says what is still to do', () => {
    expect(saveBlocker(ready)).toBeNull();
    for (const [part, words] of [
      [{ channels: 0 }, /channel/],
      [{ hasCaption: false }, /caption/],
      [{ couponWrong: true }, /discount code/],
      [{ unnamed: ['சேலை'] }, /name for the picture .*சேலை/],
      [{ soldOut: ['Vase'] }, /sold out/],
      [{ outdated: ['₹1,299'] }, /which caption/],
    ] as const) {
      expect(saveBlocker({ ...ready, ...part })).toMatch(words);
    }
  });

  it('lets a person choose between the new caption and their own', () => {
    const notice = (outdated: string[]) =>
      renderToStaticMarkup(
        createElement(CaptionNotice, { outdated, onNew: () => {}, onKeep: () => {} })
      );
    expect(notice(['₹1,299', 'SAVE10'])).toMatch(
      /role="alert".*still says ₹1,299, SAVE10.*Use the new caption.*Keep mine/
    );
    expect(notice([])).toContain('Check that it still fits.');
    expect(
      renderToStaticMarkup(
        createElement(SoldOutNotice, { names: ['Vase'], onUse: () => {}, onTakeOut: () => {} })
      )
    ).toMatch(/Vase.*Use anyway/);
  });
});
