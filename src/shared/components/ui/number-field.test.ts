import { describe, expect, it } from 'vitest';
import { typedNumber } from './number-field';

describe('number field', () => {
  it('does not take an emptied field for a zero', () => {
    expect(typedNumber('')).toBeNull();
    expect(typedNumber(' ')).toBeNull();
    expect(typedNumber('0')).toBe(0);
    expect(typedNumber('48')).toBe(48);
    expect(typedNumber('1.5')).toBe(1.5);
  });
});
