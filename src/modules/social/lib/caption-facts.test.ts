import { describe, expect, it } from 'vitest';
import { outdatedParts, sameBasis, type CaptionBasis } from './caption-facts';

const single = {
  name: 'Bedsheet, Single',
  price: '₹1,299',
  from: false,
  oldPrice: '₹1,599',
  percent: 18,
};
const basis = (part: Partial<CaptionBasis> = {}): CaptionBasis => ({
  products: [single],
  layout: 'offer',
  language: 'english',
  coupon: 'SAVE10',
  ...part,
});
const double = {
  ...single,
  name: 'Bedsheet, Double',
  price: '₹1,899',
  oldPrice: null,
  percent: null,
};

describe('sameBasis', () => {
  it('sees a change of variant, layout, language, code and product', () => {
    expect(sameBasis(basis(), basis())).toBe(true);
    for (const change of [
      { products: [double] },
      { products: [single, double] },
      { products: [{ ...single, from: true }] },
      { layout: 'clean' as const },
      { language: 'hindi' as const },
      { coupon: null },
    ]) {
      expect(sameBasis(basis(), basis(change))).toBe(false);
    }
  });
});

describe('outdatedParts', () => {
  const now = basis({ products: [double], coupon: 'NEW20' });

  it('finds old prices, percentages and codes, however they are written', () => {
    const find = (caption: string) => outdatedParts(caption, basis(), now);
    expect(find('Only ₹1,299 instead of ₹1,599, 18% off with save10')).toEqual([
      '₹1,299',
      '₹1,599',
      '18%',
      'SAVE10',
    ]);
    expect(find('Rs. 1299/-')).toEqual(['₹1,299']);
    expect(find('सिर्फ १,२९९ रुपये')).toEqual(['₹1,299']);
    expect(find('A soft bedsheet, 12 990 threads, ₹1,899')).toEqual([]);
  });

  it('leaves what is still true alone', () => {
    const text = '₹1,299, 18% off, SAVE10';
    expect(outdatedParts(text, basis(), basis({ layout: 'clean' }))).toEqual([]);
    expect(outdatedParts(text, basis(), basis({ products: [double, single] }))).toEqual([]);
    // The same amount is another promise once it is only the lowest one.
    const lowest = { ...single, from: true, oldPrice: null, percent: null };
    expect(outdatedParts('₹1,299', basis(), basis({ products: [lowest] }))).toEqual(['₹1,299']);
  });
});
