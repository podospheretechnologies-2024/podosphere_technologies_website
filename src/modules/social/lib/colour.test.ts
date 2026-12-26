import { describe, expect, it } from 'vitest';
import { contrastText, parseHexColour } from './colour';

describe('colour', () => {
  it('reads short and long hex and falls back on anything else', () => {
    expect(parseHexColour(' #abc ', '#000000')).toBe('#AABBCC');
    expect(parseHexColour('#2233ff', '#000000')).toBe('#2233FF');
    expect(parseHexColour('blue', '#000000')).toBe('#000000');
  });

  it('puts dark text on light colours and light text on dark ones', () => {
    expect(contrastText('#FBBF24')).toBe('#0F172A');
    expect(contrastText('#2233FF')).toBe('#FFFFFF');
  });
});
