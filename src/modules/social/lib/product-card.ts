import { NEW_ARRIVAL_DAYS, type ProductLayout } from '../config/product-post';
import type { ShopProduct } from '../types/product-post';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What a picture or a caption may say about a product: only what the shop itself shows. */
export interface ProductCard {
  name: string;
  /** Null when the shop has no price for it. */
  price: string | null;
  /** Variants cost different amounts and none is chosen, so `price` is the lowest one. */
  from: boolean;
  oldPrice: string | null;
  /** Whole percent below the old price, rounded down; null without a real discount. */
  percent: number | null;
  isNew: boolean;
  soldOut: boolean;
}

export function formatPrice(amount: number, currency: string): string {
  const digits = Number.isInteger(amount) ? 0 : 2;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
      .format(amount)
      .replace(/\s/g, ' ');
  } catch {
    return `${currency} ${amount.toLocaleString('en-IN')}`;
  }
}

/** Rounded down, so a picture never promises more than the shop gives. */
export function percentOff(price: number, oldPrice: number | null): number | null {
  if (!oldPrice || price <= 0 || oldPrice <= price) return null;
  // Whole paise first: 0.7 * 100 is 70.00000000000001 and 0.29 * 100 is 28.999999999999996.
  const now = Math.round(price * 100);
  const before = Math.round(oldPrice * 100);
  const percent = Math.floor(((before - now) * 100) / before);
  return percent >= 1 ? percent : null;
}

function amounts(product: ShopProduct, variantId: string | null | undefined) {
  const chosen = product.variants.find((variant) => variant.id === variantId);
  if (chosen) return { price: chosen.price, old: chosen.compareAtPrice, from: false };

  if (product.moreVariants) {
    return {
      price: product.minPrice,
      old: null,
      from: product.minPrice !== product.maxPrice,
    };
  }
  const inStock = product.variants.filter((variant) => variant.available);
  const pool = inStock.length > 0 ? inStock : product.variants;
  if (pool.length === 0) return { price: product.minPrice, old: null, from: false };
  const price = Math.min(...pool.map((variant) => variant.price));
  const from = pool.some((variant) => variant.price !== price);
  // One old price for all of them is only true when every variant has one; then the lowest counts.
  const olds = pool.map((variant) => variant.compareAtPrice ?? 0);
  return { price, old: from ? null : Math.min(...olds), from };
}

export function productCard(
  product: ShopProduct,
  variantId?: string | null,
  now = Date.now()
): ProductCard {
  const { price, old, from } = amounts(product, variantId);
  const chosen = product.variants.find((variant) => variant.id === variantId);
  const percent = percentOff(price, old);
  const online = product.publishedAt ? Date.parse(product.publishedAt) : NaN;
  return {
    name: product.title.replace(/\s+/g, ' ').trim(),
    price: price > 0 ? formatPrice(price, product.currency) : null,
    from,
    oldPrice: percent !== null && old ? formatPrice(old, product.currency) : null,
    percent,
    isNew: online <= now && now - online <= NEW_ARRIVAL_DAYS * DAY_MS,
    soldOut: chosen ? !chosen.available : !product.available,
  };
}

/** Why this layout would say something that is not true of the products; null when it fits. */
export function layoutProblem(
  layout: ProductLayout,
  cards: readonly Pick<ProductCard, 'name' | 'price' | 'percent' | 'isNew' | 'from'>[]
): string | null {
  const wrong = cards.filter((card) => {
    if (layout === 'offer') return card.percent === null;
    if (layout === 'new-arrival') return !card.isNew;
    return layout === 'price-card' && card.price === null;
  });
  if (wrong.length === 0) return null;
  const what =
    cards.length === 1
      ? 'This product'
      : wrong.length === 1
        ? wrong[0].name
        : `${wrong.length} products`;
  const many = cards.length > 1 && wrong.length > 1;
  if (layout === 'offer') {
    return wrong.some((card) => card.from)
      ? 'The prices differ by variant. Choose one variant with a “compare at” price.'
      : `${what} ${many ? 'have' : 'has'} no higher “compare at” price in Shopify.`;
  }
  if (layout === 'new-arrival') {
    return `${what} came online more than ${NEW_ARRIVAL_DAYS} days ago.`;
  }
  return `${what} ${many ? 'have' : 'has'} no price in Shopify.`;
}

/** Text for people who cannot see the picture. */
export function productAlt(card: Pick<ProductCard, 'name' | 'price' | 'from'>): string {
  if (!card.price) return card.name;
  return `${card.name}, ${card.from ? 'from ' : ''}${card.price}`;
}
