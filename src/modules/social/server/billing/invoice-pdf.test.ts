import { expect, it } from 'vitest';
import { formatInr } from './invoice-pdf';

it('writes invoice amounts with letters the font has', () => {
  expect(formatInr(2359882)).toBe('INR\u00a023,598.82');
});
