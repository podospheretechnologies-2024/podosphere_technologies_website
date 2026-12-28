import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { luminance } from '@/modules/social/lib/colour';

const css = readFileSync(new URL('./globals.css', import.meta.url), 'utf8');

/** The variables of the first block with this selector. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+): ([^;]+);/g)].map(([, name, value]) => [name, value])
  );
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const dark = tokens('.theme-social');

describe('text colours in dark mode', () => {
  const surfaces = [dark.background!, dark.surface!, dark['surface-muted']!].map(luminance);

  it.each(['danger-text', 'success-text', 'warning'])('%s can be read', (name) => {
    for (const surface of surfaces) {
      expect(contrast(luminance(dark[name]!), surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('any brand colour is light enough as text', () => {
    const lightness = Number(/max\(l, ([\d.]+)\)/.exec(dark['primary-text']!)?.[1]);
    // The luminance of a grey is its OKLCH lightness to the power of three.
    for (const surface of surfaces) {
      expect(contrast(lightness ** 3, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('white text on buttons keeps its colour behind it', () => {
    for (const name of ['primary', 'danger']) {
      expect(contrast(1, luminance(dark[name]!))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

it('the light themes set every text colour that dark mode changes', () => {
  for (const selector of ['.theme-marketing', '.theme-social.theme-social-light']) {
    expect(Object.keys(tokens(selector))).toEqual(
      expect.arrayContaining(['primary-text', 'danger-text', 'success-text'])
    );
  }
});

it('fields have 16px text on phones, so an iPhone does not zoom in', () => {
  expect(css).toMatch(
    /@media \(width < 48rem\) \{\s*input,\s*select,\s*textarea \{\s*font-size: 16px;/
  );
});
