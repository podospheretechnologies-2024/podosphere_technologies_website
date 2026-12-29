import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  SLIDE_HEIGHT,
  SLIDE_LAYOUTS,
  SLIDE_LIMITS,
  SLIDE_LOOKS,
  SLIDE_WIDTH,
} from '../../../config/ai-team';
import type { TeamSlide } from '../../../types/ai-team';
import type { BrandVisuals } from '../../media/template-renderer';
import { cleanText } from './clean-text';
import { buildSlide, cleanSlide, SAFE } from './layouts';
import { slideLogo } from './logo';
import { renderSlide, slideProblems } from './render-slide';
import { drawText, layoutText, markWords } from './shape-text';
import { contrast, mix, slideTheme, TEXT_CONTRAST, TITLE_CONTRAST } from './theme';

const slideOf = (part: Partial<TeamSlide>): TeamSlide => ({
  layout: 'point',
  label: '',
  title: '',
  highlight: '',
  text: '',
  items: [],
  leftLabel: '',
  leftText: '',
  rightLabel: '',
  rightText: '',
  ...part,
});

const brandOf = (primary: string, accent = '#FF9A2E'): BrandVisuals => ({
  brandName: 'Test & <Brand>',
  logoDataUri: null,
  primary,
  accent,
  text: '#FFFFFF',
  mutedText: '#DDDDDD',
});

const ENGLISH = 'We look at your store and say what has to change first, and what can wait. ';
const HINDI = 'ग्राहक को प्रोडक्ट साफ़ दिखना चाहिए और विज्ञापन में वही बात हो जो दुकान पर है ';

function filled(layout: TeamSlide['layout'], words: string): TeamSlide {
  const text = (length: number) => words.repeat(4).slice(0, length).trim();
  return slideOf({
    layout,
    label: text(SLIDE_LIMITS.label),
    title: text(SLIDE_LIMITS.title),
    highlight: words.split(' ').slice(0, 2).join(' '),
    text: text(SLIDE_LIMITS.text),
    items: Array.from({ length: SLIDE_LIMITS.items }, () => text(SLIDE_LIMITS.item)),
    leftLabel: text(SLIDE_LIMITS.sideLabel),
    leftText: text(SLIDE_LIMITS.sideText),
    rightLabel: text(SLIDE_LIMITS.sideLabel),
    rightText: text(SLIDE_LIMITS.sideText),
  });
}

/** Corners of everything filled that is text: filled paths, which have no stroke. */
function textBounds(svg: string) {
  const numbers = [...svg.matchAll(/<path d="([^"]*)" fill="#/g)].flatMap(([, d]) =>
    [...d!.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)] as const)
  );
  const xs = numbers.map(([x]) => x);
  const ys = numbers.map(([, y]) => y);
  const least = (values: number[]) => values.reduce((a, b) => Math.min(a, b), Infinity);
  const most = (values: number[]) => values.reduce((a, b) => Math.max(a, b), -Infinity);
  return { left: least(xs), right: most(xs), top: least(ys), bottom: most(ys) };
}

describe('renderSlide', () => {
  it('draws every layout in every look as a PNG of the right size', async () => {
    for (const layout of SLIDE_LAYOUTS) {
      for (const look of SLIDE_LOOKS) {
        const png = await renderSlide({
          slide: filled(layout, ENGLISH),
          index: 0,
          total: 3,
          look,
          brand: brandOf('#2233FF'),
        });
        const { format, width, height } = await sharp(png).metadata();
        expect([format, width, height]).toEqual(['png', SLIDE_WIDTH, SLIDE_HEIGHT]);
      }
    }
  }, 60_000);

  it('never throws because of odd text', async () => {
    const odd = [
      '',
      '   \n\t ',
      'a'.repeat(5000),
      'word '.repeat(1000),
      'שלום مرحبا 你好',
      '\u200b\u200d\u200c\ufeff\u202e',
      '\ud800 half',
      '्ा़ि',
      '👨‍👩‍👧🎉',
      '</svg><script>&"\'',
    ];
    for (const text of odd) {
      for (const layout of SLIDE_LAYOUTS) {
        const slide = slideOf({
          ...{ layout, label: text, title: text, highlight: text, text },
          items: [text, '', text],
          ...{ leftLabel: text, leftText: text, rightText: text },
        });
        const png = await renderSlide({
          slide,
          index: 1,
          total: 2,
          look: 'brand',
          brand: { ...brandOf('#FFD21F'), brandName: text },
        });
        expect(png.length).toBeGreaterThan(1000);
        expect(Array.isArray(slideProblems(slide))).toBe(true);
      }
    }
  }, 60_000);

  it('works with a broken logo', async () => {
    for (const logoDataUri of ['data:image/png;base64,AAAA', 'https://example.com/a.png', 'x']) {
      const brand = { ...brandOf('#2233FF'), logoDataUri };
      const input = {
        slide: slideOf({ title: 'Hello' }),
        index: 0,
        total: 1,
        look: 'light' as const,
      };
      const withName = await renderSlide({ ...input, brand: { ...brand, logoDataUri: null } });
      expect((await renderSlide({ ...input, brand })).equals(withName)).toBe(true);
    }
  });
});

describe('layout', () => {
  const theme = slideTheme('brand', brandOf('#2233FF'));

  it('keeps full fields inside the safe area, above the footer', () => {
    for (const words of [ENGLISH, HINDI, 'Unbreakablewordwithoutanyspace'.repeat(3)]) {
      for (const layout of SLIDE_LAYOUTS) {
        const { svg } = buildSlide({
          slide: cleanSlide(filled(layout, words)),
          theme,
          index: 0,
          total: 5,
        });
        const { left, right, top, bottom } = textBounds(svg);
        // Hindi letters and the quote mark stick out a few pixels where the eye does not see it.
        expect(left).toBeGreaterThan(SAFE - 14);
        expect(right).toBeLessThan(SLIDE_WIDTH - SAFE + 6);
        expect(top).toBeGreaterThan(SAFE - 6);
        expect(bottom).toBeLessThan(1170);
      }
    }
  });

  it('has nothing in it that loads or runs', () => {
    const slide = slideOf({ title: '<image href="http://x"/>', text: 'url(http://x) &amp;' });
    const { svg } = buildSlide({ slide: cleanSlide(slide), theme, index: 0, total: 1 });
    expect(svg).not.toMatch(/http|<image|<text|&/);
  });

  it('says "Swipe" only when there is a next slide', () => {
    const slide = cleanSlide(slideOf({ layout: 'cover', title: 'Hello' }));
    const one = buildSlide({ slide, theme, index: 0, total: 1 }).svg;
    const many = buildSlide({ slide, theme, index: 0, total: 2 }).svg;
    expect(one).not.toContain('<circle');
    expect(many).toContain('<circle');
  });
});

describe('text', () => {
  const style = { weight: 700, lineHeight: 1.1 } as const;

  it('joins Hindi letters', () => {
    const joined = layoutText(cleanText('क्ष'), style, 100, 900);
    const apart = layoutText(cleanText('कष'), style, 100, 900);
    expect(joined.width).toBeLessThan(apart.width * 0.75);
  });

  it('wraps by measured width and keeps lines of a title about even', () => {
    const block = layoutText(
      cleanText('Seven things we check before a launch'),
      { ...style, balance: true },
      100,
      900
    );
    expect(block.lines.length).toBeGreaterThan(1);
    const widths = block.lines.map((line) => line.width * 100);
    expect(Math.max(...widths)).toBeLessThanOrEqual(900);
    expect(Math.min(...widths)).toBeGreaterThan(Math.max(...widths) * 0.5);
  });

  it('cuts only when asked, and says so', () => {
    const text = cleanText('one two three four five six seven eight nine ten');
    expect(layoutText(text, style, 100, 500).cut).toBe(false);
    const cut = layoutText(text, style, 100, 500, { maxLines: 2 });
    expect(cut.cut).toBe(true);
    expect(cut.lines).toHaveLength(2);
    expect(cut.width).toBeLessThanOrEqual(500);
  });

  it('finds the highlight as whole words', () => {
    expect(markWords('Get more sales, today', 'SALES')).toEqual([false, false, true, false]);
    expect(markWords('Run ads for days', 'ad')).toEqual([false, false, false, false]);
    expect(markWords('Same words', 'same words')).toEqual([false, false]);
    expect(markWords('सही घी की पहचान', 'घी की')).toEqual([false, true, true, false]);
  });

  it('draws nothing for nothing', () => {
    expect(drawText(layoutText(cleanText(''), style, 100, 900), 0, 0, '#000000')).toBe('');
  });

  it('turns fancy letters into plain ones and drops what the font lacks', () => {
    expect(cleanText('𝗕𝗼𝗹𝗱 ₹999 ➡️ go\u200b')).toEqual({ text: 'Bold ₹999 → go', missing: [] });
    expect(cleanText('Hi 👨‍👩‍👧 א')).toEqual({ text: 'Hi', missing: ['👨‍👩‍👧', 'א'] });
  });
});

describe('colours', () => {
  const COLOURS = ['#2233FF', '#FFD21F', '#FFFFFF', '#000000', '#F6C9D3', '#767676', '#E4405F'];

  it('keeps every text readable for any pair of brand colours', () => {
    for (const primary of [...COLOURS, '#FF6B1A', '#14532D', '#00FF00']) {
      for (const accent of COLOURS) {
        for (const look of SLIDE_LOOKS) {
          const theme = slideTheme(look, brandOf(primary, accent));
          const { bg, shape, ink, body, mark, strong, card, tick } = theme;
          const pairs: [string, string, number][] = [
            [ink, bg, TEXT_CONTRAST],
            [ink, shape, TEXT_CONTRAST],
            [body, bg, TEXT_CONTRAST],
            [body, shape, TEXT_CONTRAST],
            [strong.ink, strong.fill, TEXT_CONTRAST],
            [card.ink, card.fill, TEXT_CONTRAST],
            [card.body, card.fill, TEXT_CONTRAST],
            [tick.ink, tick.fill, TEXT_CONTRAST],
            ...(mark.kind === 'box'
              ? [[mark.colour, mark.fill, TEXT_CONTRAST] as [string, string, number]]
              : [
                  [mark.colour, bg, TITLE_CONTRAST] as [string, string, number],
                  [mark.colour, shape, TITLE_CONTRAST] as [string, string, number],
                ]),
          ];
          for (const [text, background, least] of pairs) {
            expect(
              contrast(text, background),
              `${look} ${primary} ${accent}: ${text} on ${background}`
            ).toBeGreaterThanOrEqual(least);
          }
        }
      }
    }
  });

  it('uses the brand colour as it is, and mixes in between', () => {
    expect(slideTheme('brand', brandOf('#FFD21F')).bg).toBe('#FFD21F');
    expect(slideTheme('brand', brandOf('not a colour')).bg).toMatch(/^#[0-9A-F]{6}$/);
    expect(mix('#000000', '#FFFFFF', 0.5)).toBe('#808080');
  });
});

describe('logo', () => {
  const logoOf = (colour: string) =>
    `data:image/svg+xml;base64,${Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><circle cx="30" cy="30" r="25" fill="${colour}"/><rect x="80" y="10" width="110" height="14" fill="${colour}"/></svg>`
    ).toString('base64')}`;

  it('puts a plate under a logo only when it would vanish', async () => {
    expect((await slideLogo(logoOf('#2233FF'), '#FFFFFF'))?.plate).toBeNull();
    expect((await slideLogo(logoOf('#2233FF'), '#2233FF'))?.plate).toBe('#FFFFFF');
    expect((await slideLogo(logoOf('#FFFFFF'), '#F7F4EE'))?.plate).toBe('#0B0B12');
  });

  it('gives the slide a PNG of our own, never the SVG', async () => {
    const logo = await slideLogo(logoOf('#2233FF'), '#FFFFFF');
    expect(logo?.dataUri).toMatch(/^data:image\/png;base64,/);
    expect(logo!.width).toBeLessThanOrEqual(260);
    expect(logo!.height).toBeLessThanOrEqual(58);
  });
});

describe('slideProblems', () => {
  it('says nothing about a good slide', () => {
    expect(
      slideProblems(slideOf({ title: 'सही घी की पहचान', text: 'Only ₹499 → order today' }))
    ).toEqual([]);
  });

  it('names what is cut and what cannot be drawn', () => {
    const problems = slideProblems(
      slideOf({ layout: 'list', title: 'Hello 🎉', items: Array(8).fill('long words '.repeat(30)) })
    );
    expect(problems).toEqual([
      'The list is too long for the slide and is cut. Make it shorter.',
      'The list has more than 6 points. The rest is left out.',
      'The slide font cannot draw 🎉, so it is left out.',
    ]);
  });

  it('says nothing about fields that the layout does not show', () => {
    expect(slideProblems(slideOf({ title: 'Hello', items: ['🎉'], leftText: '🎉' }))).toEqual([]);
  });
});
