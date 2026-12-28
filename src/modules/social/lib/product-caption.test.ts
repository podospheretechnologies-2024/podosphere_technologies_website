import { describe, expect, it } from 'vitest';
import { CAPTION_LANGUAGES, PRODUCT_LAYOUTS } from '../config/product-post';
import {
  captionLanguageOf,
  channelText,
  forgottenVariants,
  productCaption,
  productFacts,
} from './product-caption';

const vase = { name: 'Clay vase', price: '₹799', from: false, oldPrice: '₹999', percent: 20 };
const lamp = { name: 'दीया', price: '₹99', from: true, oldPrice: null, percent: null };
const link = { name: 'Clay vase', url: 'https://shop.example/products/vase' };

describe('productCaption', () => {
  it('is short, repeats only facts and has no em dash in every language and layout', () => {
    for (const language of CAPTION_LANGUAGES) {
      for (const layout of PRODUCT_LAYOUTS) {
        for (const products of [[vase], [vase, lamp]]) {
          const text = productCaption({ products, layout, language });
          for (const { name, price } of products) {
            expect(text).toContain(name);
            expect(text).toContain(price);
          }
          expect(text).not.toMatch(/[—–]|undefined|null|NaN/);
          expect(text).not.toMatch(/best|only|hurry|limited|premium|सबसे|सिर्फ|jaldi|sirf/i);
          expect(text.length).toBeLessThan(260);
        }
      }
    }
  });

  it('names the discount and the code', () => {
    const input = { products: [vase], layout: 'offer' as const, coupon: 'SAVE10' };
    expect(productCaption({ ...input, language: 'english' })).toBe(
      '20% off: Clay vase\nNow ₹799 instead of ₹999\n\nUse code SAVE10 at checkout.\nTake a closer look on our website.'
    );
    expect(productCaption({ ...input, language: 'hindi' })).toContain('Clay vase पर 20% की छूट');
    expect(productCaption({ ...input, language: 'hinglish' })).toContain('₹999 ki jagah ₹799 mein');
  });

  it('stays true when the post goes out weeks later', () => {
    const say = (layout: 'offer' | 'new-arrival', language: 'hindi' | 'hinglish') =>
      productCaption({ products: [vase, lamp], layout, language }).split('\n')[0];
    expect(say('offer', 'hindi')).toBe('इन पर छूट है:');
    expect(say('offer', 'hinglish')).toBe('In par offer hai:');
    expect(say('new-arrival', 'hindi')).toBe('हमारे स्टोर में नए प्रोडक्ट:');
    expect(say('new-arrival', 'hinglish')).toBe('Humare store ke naye products:');
  });

  it('works without a price and without products', () => {
    const bare = { ...vase, price: null, oldPrice: null, percent: null };
    expect(productCaption({ products: [bare], layout: 'clean', language: 'english' })).toBe(
      'Clay vase\n\nTake a closer look on our website.'
    );
    expect(productCaption({ products: [], layout: 'clean', language: 'english' })).toBe('');
  });
});

describe('channelText', () => {
  it('puts the plain link under the text, and "Link in bio" on Instagram', () => {
    expect(channelText('Hi ', [link], 'english', 'link')).toBe(`Hi\n\n${link.url}`);
    expect(channelText('Hi', [link], 'english', 'bio')).toBe('Hi\n\nLink in bio.');
    expect(channelText('Hi', [link], 'hindi', 'bio')).toContain('लिंक बायो में है।');
    expect(channelText('Hi', [link], 'hinglish', 'bio')).toContain('Link bio mein hai.');
  });

  it('names the products when there are several, and adds nothing twice', () => {
    const other = { name: 'Lamp', url: 'https://shop.example/products/lamp' };
    expect(channelText('Hi', [link, other], 'english', 'link')).toBe(
      `Hi\n\nClay vase: ${link.url}\nLamp: ${other.url}`
    );
    expect(channelText(`Hi ${link.url}`, [link], 'english', 'link')).toBe(`Hi ${link.url}`);
    expect(channelText('Hi. Link in bio.', [link], 'english', 'bio')).toBe('Hi. Link in bio.');
  });
});

it('takes the first language of the brand kit', () => {
  expect(captionLanguageOf('English, Hinglish for Instagram')).toBe('english');
  expect(captionLanguageOf('Hinglish')).toBe('hinglish');
  expect(captionLanguageOf('हिन्दी')).toBe('hindi');
  expect(captionLanguageOf('Hindi and English')).toBe('hindi');
  for (const none of [null, '', 'Marathi']) expect(captionLanguageOf(none)).toBe('english');
});

it('notices when the AI drops the variant that a price belongs to', () => {
  const cards = [{ variant: 'Single / Blue' }, { variant: null }];
  expect(forgottenVariants('Our single bedsheet in BLUE, ₹899', cards)).toEqual([]);
  expect(forgottenVariants('Our bedsheet, ₹899', cards)).toEqual(['Single / Blue']);
});

it('gives the AI facts only', () => {
  const facts = productFacts({
    products: [vase],
    layout: 'offer',
    language: 'hinglish',
    coupon: 'SAVE10',
  });
  expect(facts).toContain('Product: Clay vase, price ₹799, instead of ₹999 (20% off)');
  expect(facts).toContain('Discount code: SAVE10');
  expect(facts).toMatch(/Do not add qualities, reviews, stock/);
  expect(facts).not.toContain('http');
});
