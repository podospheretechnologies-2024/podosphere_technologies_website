import { describe, expect, it } from 'vitest';
import { formatMoneyParts, moneyParts, oneCurrency } from './money-parts';

describe('money of several ad accounts', () => {
  it('adds up per currency and never across currencies', () => {
    const parts = moneyParts([
      { currency: 'USD', amount: 10.1 },
      { currency: 'INR', amount: 1000 },
      { currency: 'USD', amount: 20.2 },
    ]);
    expect(parts).toEqual([
      { currency: 'INR', amount: 1000 },
      { currency: 'USD', amount: 30.3 },
    ]);
    expect(formatMoneyParts(parts)).toBe('₹1,000 + $30');
    expect(formatMoneyParts([])).toBe('');
  });

  it('names the currency only when all accounts share it', () => {
    expect(oneCurrency([{ currency: 'INR' }, { currency: 'INR' }])).toBe('INR');
    expect(oneCurrency([{ currency: 'INR' }, { currency: 'USD' }])).toBeNull();
    expect(oneCurrency([])).toBeNull();
  });
});
