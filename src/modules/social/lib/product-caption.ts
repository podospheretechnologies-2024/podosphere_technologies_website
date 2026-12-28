import type { CaptionLanguage, ProductLayout } from '../config/product-post';
import type { ProductCard } from './product-card';

/**
 * Captions for product posts, without AI: short templates that only repeat what the shop shows.
 * Nothing here may praise the product, hurry people or say something about stock.
 */
export type CaptionProduct = Pick<ProductCard, 'name' | 'price' | 'from' | 'oldPrice' | 'percent'>;

interface Words {
  /** "₹799", "from ₹799" or "₹799 instead of ₹999". */
  price: (product: CaptionProduct) => string | null;
  single: Record<ProductLayout, (name: string, price: string | null, percent: number) => string>;
  several: Record<ProductLayout, string>;
  percent: (percent: number) => string;
  coupon: (code: string) => string;
  look: string;
  linkInBio: string;
}

const lines = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join('\n');

const WORDS: Record<CaptionLanguage, Words> = {
  english: {
    price: ({ price, from, oldPrice }) =>
      price && (oldPrice ? `${price} instead of ${oldPrice}` : from ? `From ${price}` : price),
    single: {
      'price-card': (name, price) => lines(name, price),
      offer: (name, price, percent) => lines(`${percent}% off: ${name}`, price && `Now ${price}`),
      'new-arrival': (name, price) => lines(`New in: ${name}`, price),
      clean: (name, price) => lines(name, price),
    },
    several: {
      'price-card': 'A few things from our store:',
      offer: 'On offer in our store:',
      'new-arrival': 'New in our store:',
      clean: 'From our store:',
    },
    percent: (percent) => `${percent}% off`,
    coupon: (code) => `Use code ${code} at checkout.`,
    look: 'Take a closer look on our website.',
    linkInBio: 'Link in bio.',
  },
  hindi: {
    price: ({ price, from, oldPrice }) =>
      price &&
      (oldPrice
        ? `${oldPrice} की जगह ${price} में`
        : from
          ? `कीमत ${price} से शुरू`
          : `कीमत ${price}`),
    single: {
      'price-card': (name, price) => lines(name, price),
      offer: (name, price, percent) => lines(`${name} पर ${percent}% की छूट`, price),
      'new-arrival': (name, price) => lines(`नया आया है: ${name}`, price),
      clean: (name, price) => lines(name, price),
    },
    several: {
      'price-card': 'हमारे स्टोर से कुछ चीज़ें:',
      offer: 'इन पर छूट है:',
      'new-arrival': 'हमारे स्टोर में नए प्रोडक्ट:',
      clean: 'हमारे स्टोर से:',
    },
    percent: (percent) => `${percent}% की छूट`,
    coupon: (code) => `चेकआउट पर कोड ${code} लगाइए।`,
    look: 'पूरी जानकारी हमारी वेबसाइट पर देखिए।',
    linkInBio: 'लिंक बायो में है।',
  },
  hinglish: {
    price: ({ price, from, oldPrice }) =>
      price &&
      (oldPrice
        ? `${oldPrice} ki jagah ${price} mein`
        : from
          ? `Price ${price} se shuru`
          : `Price ${price}`),
    single: {
      'price-card': (name, price) => lines(name, price),
      offer: (name, price, percent) => lines(`${name} par ${percent}% off`, price),
      'new-arrival': (name, price) => lines(`Naya aaya hai: ${name}`, price),
      clean: (name, price) => lines(name, price),
    },
    several: {
      'price-card': 'Humare store se kuch cheezein:',
      offer: 'In par offer hai:',
      'new-arrival': 'Humare store ke naye products:',
      clean: 'Humare store se:',
    },
    percent: (percent) => `${percent}% off`,
    coupon: (code) => `Checkout par code ${code} lagaiye.`,
    look: 'Poori details humari website par dekhiye.',
    linkInBio: 'Link bio mein hai.',
  },
};

export function productCaption(input: {
  products: readonly CaptionProduct[];
  layout: ProductLayout;
  language: CaptionLanguage;
  coupon?: string | null;
}): string {
  const { products, layout, language, coupon } = input;
  const words = WORDS[language];
  if (products.length === 0) return '';
  const [first] = products;
  const main =
    products.length === 1
      ? words.single[layout](first.name, words.price(first), first.percent ?? 0)
      : lines(
          words.several[layout],
          ...products.map((product) => {
            const price = words.price(product);
            const off =
              layout === 'offer' && product.percent ? `${words.percent(product.percent)}, ` : '';
            return `• ${product.name}${price ? `: ${off}${price}` : ''}`;
          })
        );
  return [main, lines(coupon ? words.coupon(coupon) : null, words.look)].join('\n\n');
}

export interface ProductLink {
  name: string;
  url: string;
}

/**
 * The caption with where to buy under it. Instagram does not make links in a caption clickable, so
 * there it says where the link is. A link that a person typed already is not added again.
 */
export function channelText(
  caption: string,
  links: readonly ProductLink[],
  language: CaptionLanguage,
  kind: 'link' | 'bio'
): string {
  const text = caption.trim();
  const { linkInBio } = WORDS[language];
  const missing = links.filter(({ url }) => !text.includes(url));
  const tail =
    kind === 'bio'
      ? text.includes(linkInBio)
        ? ''
        : linkInBio
      : lines(...missing.map(({ name, url }) => (links.length > 1 ? `${name}: ${url}` : url)));
  return [text, tail].filter(Boolean).join('\n\n');
}

/** The first language that the brand kit's free text names; English when it names none. */
export function captionLanguageOf(brandLanguages: string | null | undefined): CaptionLanguage {
  const found = /hinglish|hindi|हिन्दी|हिंदी|english/i
    .exec(brandLanguages ?? '')?.[0]
    .toLowerCase();
  if (!found || found === 'english') return 'english';
  return found === 'hinglish' ? 'hinglish' : 'hindi';
}

/** Variants that the AI left out of its caption, so that a price would seem true of all of them. */
export function forgottenVariants(
  caption: string,
  products: readonly Pick<ProductCard, 'variant'>[]
): string[] {
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const written = new Set(words(caption));
  return products.flatMap(({ variant }) =>
    variant && words(variant).some((word) => !written.has(word)) ? [variant] : []
  );
}

/** All that "Improve with AI" gets to know: facts from the shop, and what it must not make up. */
export function productFacts(input: {
  products: readonly CaptionProduct[];
  layout: ProductLayout;
  language: CaptionLanguage;
  coupon?: string | null;
}): string {
  const { products, language, coupon, layout } = input;
  const name = {
    english: 'English',
    hindi: 'Hindi',
    hinglish: 'Hinglish (Hindi in Latin letters)',
  };
  return lines(
    `Write a short, natural caption in ${name[language]} for a post with product pictures.`,
    'Use only these facts. Write every product name as it is here, with its variant. Do not add qualities, reviews, stock, deadlines, prices or links.',
    layout === 'new-arrival' ? 'The products are new in the store.' : null,
    ...products.map((product) =>
      [
        `Product: ${product.name}`,
        product.price && `price ${product.from ? 'from ' : ''}${product.price}`,
        product.oldPrice && `instead of ${product.oldPrice} (${product.percent}% off)`,
      ]
        .filter(Boolean)
        .join(', ')
    ),
    coupon ? `Discount code: ${coupon}` : null
  );
}
