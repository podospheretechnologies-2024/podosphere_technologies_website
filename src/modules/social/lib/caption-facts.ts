import type { CaptionLanguage, ProductLayout } from '../config/product-post';
import type { CaptionProduct } from './product-caption';

/** What a caption was written from. A caption that a person or AI changed keeps these beside it. */
export interface CaptionBasis {
  products: readonly CaptionProduct[];
  layout: ProductLayout;
  language: CaptionLanguage;
  coupon: string | null;
}

export function sameBasis(one: CaptionBasis, other: CaptionBasis): boolean {
  const facts = ({ products, layout, language, coupon }: CaptionBasis) =>
    JSON.stringify([
      products.map(({ name, price, from, oldPrice, percent }) => [
        name,
        price,
        from,
        oldPrice,
        percent,
      ]),
      layout,
      language,
      coupon,
    ]);
  return facts(one) === facts(other);
}

/** Every number in a text, however it is written: "₹1,299", "Rs. 1299/-" and "१,२९९" are one. */
function numbersIn(text: string): Set<number> {
  const plain = text.replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966));
  return new Set(
    (plain.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((found) => Number(found.replaceAll(',', '')))
  );
}

/** Prices, percentages and codes of `written` that are no longer true and still in the caption. */
export function outdatedParts(
  caption: string,
  written: CaptionBasis,
  current: CaptionBasis
): string[] {
  const amounts = ({ products }: CaptionBasis) =>
    products.flatMap(({ price, from, oldPrice, percent }) => [
      ...(price ? [`${from ? 'from ' : ''}${price}`] : []),
      ...(oldPrice ? [oldPrice] : []),
      ...(percent === null ? [] : [`${percent}%`]),
    ]);
  const now = new Set(amounts(current));
  const numbers = numbersIn(caption);
  const old = [...new Set(amounts(written))].filter(
    (amount) => !now.has(amount) && [...numbersIn(amount)].some((number) => numbers.has(number))
  );
  const { coupon } = written;
  const oldCode =
    coupon && coupon !== current.coupon && caption.toLowerCase().includes(coupon.toLowerCase());
  return oldCode ? [...old, coupon] : old;
}
