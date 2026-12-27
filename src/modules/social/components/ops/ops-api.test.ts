import { describe, expect, it } from 'vitest';
import { formatInr } from './ops-api';

describe('amounts on the client desk', () => {
  it('shows paise only when there are some', () => {
    expect(formatInr(25000)).toBe('₹25,000');
    expect(formatInr(1500.5)).toBe('₹1,500.50');
    expect(formatInr(0)).toBe('₹0');
    expect(formatInr(null)).toBe('—');
  });

  it('shortens large round figures', () => {
    expect(formatInr(250_000, true)).toBe('₹2.5L');
    expect(formatInr(50_000, true)).toBe('₹50,000');
  });
});
