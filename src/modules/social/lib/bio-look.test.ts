import { describe, expect, it } from 'vitest';
import { BIO_BUTTON_STYLES } from '../config/bio';
import type { BioLook } from '../types/bio';
import { blockOrder, isClassicPage, lookOf, lookVariables } from './bio-look';
import { contrast } from './colour';

const look = (part: Partial<BioLook>): BioLook => ({
  background: '#FFFFFF',
  button: '#111111',
  buttonStyle: 'rounded',
  font: 'geist',
  logoUrl: null,
  coverUrl: null,
  socials: [],
  ...part,
});

describe('lookVariables', () => {
  const colours = ['#FFFFFF', '#000000', '#FFD23F', '#777777', '#E8B7C4', '#7B1F33', '#1B0F18'];

  it('keeps every text readable, whatever two colours a client picks', () => {
    for (const background of colours) {
      for (const button of colours) {
        for (const buttonStyle of BIO_BUTTON_STYLES) {
          const css = lookVariables(look({ background, button, buttonStyle }));
          const under = buttonStyle === 'outline' ? background : css['--bio-button'];
          const pairs = [
            [css['--bio-ink'], background],
            [css['--bio-soft'], background],
            [css['--bio-button-ink'], under],
            [css['--bio-label-ink'], css['--bio-label']],
          ];
          for (const [text, on] of pairs) {
            expect(contrast(text, on), `${text} on ${on}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });

  it('gives a button in the colour of the page an edge', () => {
    const css = lookVariables(look({ background: '#FFFFFF', button: '#FFFFFF' }));
    expect(css['--bio-button-line']).not.toBe('#FFFFFF');
  });
});

it('keeps a page classic until it has a look or a product', () => {
  expect(isClassicPage({ look: null, items: [] })).toBe(true);
  expect(isClassicPage({ look: look({}), items: [] })).toBe(false);
  const item = { id: 'i', kind: 'product' as const, title: '', imageUrl: null, price: null };
  expect(isClassicPage({ look: null, items: [item] })).toBe(false);
  expect(lookOf({ look: null, theme: 'dark' }).background).toBe('#0A0A0A');
  expect(lookOf({ look: null, theme: 'gone' })).toEqual(lookOf({ look: null, theme: 'light' }));
});

it('always has every block once', () => {
  expect(blockOrder(null)).toEqual(['shop', 'posts', 'links']);
  expect(blockOrder(['links', 'links', 'spam'])).toEqual(['links', 'shop', 'posts']);
});
