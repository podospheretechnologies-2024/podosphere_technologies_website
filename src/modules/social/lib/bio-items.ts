import { BIO_PRICE_MAX_AGE_MS } from '../config/bio';
import type { BioItemFacts, BioShopItem, PublicBioItem, ShownPrice } from '../types/bio';
import type { ShopProduct } from '../types/product-post';
import { isBioImage } from './bio-image';
import {
  chosenVariant,
  formatPrice,
  percentOff,
  productCard,
  productFactsOf,
  productUrl,
} from './product-card';

const TITLE_MAX = 255;
const cut = (text: string) => [...text].slice(0, TITLE_MAX).join('');

/** What a card keeps of a product as the shop has it right now, and where it is sold. */
export function productSnapshot(
  product: ShopProduct,
  variantId: string | null,
  now: number
): BioItemFacts & { targetUrl: string } {
  const { price, oldPrice, from } = productFactsOf(product, variantId);
  const { name, soldOut } = productCard(product, variantId, now);
  const photo = chosenVariant(product, variantId)?.photo ?? product.photo;
  const targetUrl = productUrl(product, variantId);
  return {
    title: cut(name),
    imageUrl: photo && isBioImage(photo) ? photo : null,
    price: price > 0 ? price : null,
    priceFrom: from,
    compareAtPrice: oldPrice,
    currency: product.currency,
    available: !soldOut,
    // Without a page in the online store there is nothing to open.
    active: targetUrl.startsWith('https://'),
    priceCheckedAt: new Date(now).toISOString(),
    targetUrl,
  };
}

type Pictures = Pick<BioShopItem, 'coverUrl' | 'postImageUrl' | 'imageUrl'>;

/** What an item shows: the chosen cover, else the post's own picture, else the product's photo. */
export const pictureOf = ({ coverUrl, postImageUrl, imageUrl }: Pictures): string | null =>
  coverUrl ?? postImageUrl ?? imageUrl;

type PriceFacts = Pick<
  BioItemFacts,
  'price' | 'priceFrom' | 'compareAtPrice' | 'currency' | 'available' | 'priceCheckedAt'
>;

/** A price is only shown while it is known to be true; after that the shop has to say it. */
export function shownPrice(item: PriceFacts, now: number): ShownPrice {
  const checkedAt = item.priceCheckedAt ? Date.parse(item.priceCheckedAt) : NaN;
  const isFresh = now - checkedAt < BIO_PRICE_MAX_AGE_MS;
  if (!isFresh || !item.price || !item.currency) return { state: 'ask' };
  const percent = item.priceFrom ? null : percentOff(item.price, item.compareAtPrice);
  return {
    state: 'price',
    price: formatPrice(item.price, item.currency),
    from: item.priceFrom,
    oldPrice: percent === null ? null : formatPrice(item.compareAtPrice!, item.currency),
    percent,
    soldOut: !item.available,
  };
}

/** What visitors get: no addresses, and no product that the shop stopped selling. */
export function publicItems(
  items: readonly Omit<BioShopItem, 'clicks' | 'targetUrl' | 'variantId' | 'postGroup'>[],
  now: number
): PublicBioItem[] {
  return items
    .filter((item) => item.active)
    .map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
      imageUrl: pictureOf(item),
      price: item.productId ? shownPrice(item, now) : null,
    }));
}
