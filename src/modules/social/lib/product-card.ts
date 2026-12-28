import { NEW_ARRIVAL_DAYS, type ProductLayout } from '../config/product-post';
import type { ShopProduct, ShopVariant } from '../types/product-post';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What a picture or a caption may say about a product: only what the shop itself shows. */
export interface ProductCard {
  /** The product, and the variant when the price is only true of that one: "Bedsheet, Single". */
  name: string;
  /** The product alone. */
  product: string;
  /** Title of the chosen variant when other variants have another price or discount. */
  variant: string | null;
  /** Null when the shop has no price for it. */
  price: string | null;
  /** Variants cost different amounts and none is chosen, so `price` is the lowest one. */
  from: boolean;
  /** No variant is chosen, and they differ in price or discount. */
  mixed: boolean;
  oldPrice: string | null;
  /** Whole percent below the old price, rounded down; null without a real discount. */
  percent: number | null;
  isNew: boolean;
  soldOut: boolean;
}

/** Signs that the picture font can draw. For any other the code stands there: "KRW 12,000". */
const UNDRAWN_SIGN = /[^\P{Sc}₹$€£¥]/u;

export function formatPrice(amount: number, currency: string): string {
  const format = (currencyDisplay: 'symbol' | 'code') => {
    const style = { style: 'currency', currency, currencyDisplay } as const;
    // Two for most currencies, three for a Kuwaiti dinar, none for a yen.
    const usual = new Intl.NumberFormat('en-IN', style).resolvedOptions().maximumFractionDigits;
    const digits = Number.isInteger(amount) ? 0 : usual;
    return new Intl.NumberFormat('en-IN', {
      ...style,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
      .format(amount)
      .replace(/\s/g, ' ');
  };
  try {
    const price = format('symbol');
    return UNDRAWN_SIGN.test(price) ? format('code') : price;
  } catch {
    return `${currency} ${amount.toLocaleString('en-IN')}`;
  }
}

/** Rounded down, so a picture never promises more than the shop gives. */
export function percentOff(price: number, oldPrice: number | null): number | null {
  if (!oldPrice || price <= 0 || oldPrice <= price) return null;
  // Whole numbers first: 0.7 * 100 is 70.00000000000001. By 1000, for currencies with 3 decimals.
  const now = Math.round(price * 1000);
  const before = Math.round(oldPrice * 1000);
  const percent = Math.floor(((before - now) * 100) / before);
  return percent >= 1 ? percent : null;
}

/** The numbers and the variant behind a card. The server compares them with what the screen showed. */
export interface ProductFacts {
  price: number;
  /** Only with a real discount. */
  oldPrice: number | null;
  from: boolean;
  percent: number | null;
  variant: string | null;
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
/** The old price, when there is a discount to show for it. */
const oldOf = ({ price, compareAtPrice }: ShopVariant) =>
  percentOff(price, compareAtPrice) === null ? null : compareAtPrice;

/** The variant that is chosen, or undefined when there is none or it is gone from the shop. */
export function chosenVariant(
  product: ShopProduct,
  variantId: string | null | undefined
): ShopVariant | undefined {
  return product.variants.find((variant) => variant.id === variantId);
}

/** Variants that were not read may differ, so then the answer is yes. */
function variantsDiffer({ variants, moreVariants }: ShopProduct): boolean {
  const [first] = variants;
  return (
    moreVariants ||
    variants.some((entry) => entry.price !== first.price || oldOf(entry) !== oldOf(first))
  );
}

export function productFactsOf(product: ShopProduct, variantId?: string | null): ProductFacts {
  const chosen = chosenVariant(product, variantId);
  if (chosen) {
    const { price, compareAtPrice, title } = chosen;
    const percent = percentOff(price, compareAtPrice);
    return {
      price,
      oldPrice: percent === null ? null : compareAtPrice,
      from: false,
      percent,
      variant: variantsDiffer(product) ? tidy(title) || null : null,
    };
  }
  const { variants, moreVariants, minPrice, maxPrice } = product;
  const none = { oldPrice: null, percent: null, variant: null };
  if (moreVariants || variants.length === 0) {
    return { ...none, price: minPrice, from: minPrice !== maxPrice };
  }
  const inStock = variants.filter((variant) => variant.available);
  const price = Math.min(...(inStock.length > 0 ? inStock : variants).map((entry) => entry.price));
  // Sold out variants count here too: the shop still shows their price next to the others.
  if (variants.some((variant) => variant.price !== price)) return { ...none, price, from: true };
  // One old price for all of them is only true when every variant has one; then the lowest counts.
  const old = Math.min(...variants.map((variant) => variant.compareAtPrice ?? 0));
  const percent = percentOff(price, old);
  return { ...none, price, from: false, oldPrice: percent === null ? null : old, percent };
}

export const sameFacts = (one: ProductFacts, other: ProductFacts): boolean =>
  one.price === other.price &&
  one.oldPrice === other.oldPrice &&
  one.from === other.from &&
  one.percent === other.percent &&
  one.variant === other.variant;

export function productCard(
  product: ShopProduct,
  variantId?: string | null,
  now = Date.now()
): ProductCard {
  const { price, oldPrice, from, percent, variant } = productFactsOf(product, variantId);
  const chosen = chosenVariant(product, variantId);
  const online = product.publishedAt ? Date.parse(product.publishedAt) : NaN;
  const title = tidy(product.title);
  return {
    name: variant ? `${title}, ${variant}` : title,
    product: title,
    variant,
    price: price > 0 ? formatPrice(price, product.currency) : null,
    from,
    mixed: !chosen && variantsDiffer(product),
    oldPrice: oldPrice === null ? null : formatPrice(oldPrice, product.currency),
    percent,
    isNew: online <= now && now - online <= NEW_ARRIVAL_DAYS * DAY_MS,
    soldOut: chosen ? !chosen.available : !product.available,
  };
}

/** Where the product is sold, opened on the chosen variant, so the page shows the same price. */
export function productUrl(product: ShopProduct, variantId?: string | null): string {
  const chosen = chosenVariant(product, variantId);
  if (!product.url || !chosen || product.variants.length === 1) return product.url ?? '';
  const url = new URL(product.url);
  url.searchParams.set('variant', chosen.id.slice(chosen.id.lastIndexOf('/') + 1));
  return url.href;
}

/** The picture font has Latin and Hindi letters. Without one of them hardly anything is left. */
function isDrawable(text: string): boolean {
  const plain = text.normalize('NFKC');
  if (/\p{L}/u.test(plain)) return /(?=\p{L})[\p{Script=Latin}\p{Script=Devanagari}]/u.test(plain);
  return /\p{N}/u.test(plain);
}

/** Why the picture cannot say which product this is; null when it can. */
export function pictureNameProblem(
  card: Pick<ProductCard, 'product' | 'variant'>,
  pictureName: string | null | undefined
): string | null {
  const write = 'under “Name on the picture”';
  if (pictureName?.trim()) {
    return isDrawable(pictureName)
      ? null
      : `The picture font cannot write “${pictureName.trim()}”. Use English or Hindi letters ${write}.`;
  }
  if (!isDrawable(card.product)) {
    return `The picture font cannot write “${card.product}”. Write a short name in English or Hindi letters ${write}.`;
  }
  return card.variant && !isDrawable(card.variant)
    ? `The picture font cannot write the variant “${card.variant}”. Write the name with the variant in English or Hindi letters ${write}.`
    : null;
}

/** What the picture calls it: the name (a person's own when there is one) and the variant. */
export function pictureTitle(
  card: Pick<ProductCard, 'product' | 'variant'>,
  pictureName: string | null | undefined
): { name: string; variant: string | null } {
  const own = pictureName?.trim();
  const variant = card.variant && isDrawable(card.variant) ? card.variant : null;
  if (!own || !variant) return { name: own || card.product, variant };
  // Somebody who wrote the variant as well does not get it twice.
  const hasVariant = own.toLowerCase().endsWith(variant.toLowerCase());
  const name = hasVariant ? own.slice(0, -variant.length).replace(/[\s,:|–-]+$/, '') : own;
  return { name: name || card.product, variant };
}

/** Why this layout would say something that is not true of the products; null when it fits. */
export function layoutProblem(
  layout: ProductLayout,
  cards: readonly Pick<ProductCard, 'name' | 'price' | 'percent' | 'isNew' | 'mixed'>[]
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
    return wrong.some((card) => card.mixed)
      ? 'The prices or discounts differ by variant. Choose one variant with a “compare at” price.'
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
