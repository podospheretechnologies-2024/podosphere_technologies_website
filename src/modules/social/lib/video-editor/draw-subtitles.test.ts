import { describe, expect, it } from 'vitest';
import { SUBTITLE_STYLES } from '../../config/subtitle-styles';
import { drawSubtitles, readableOn, readableText, type SubtitleLook } from './draw-subtitles';
import { cuesFromText } from './subtitles';

const fonts = { clean: 'a', round: 'b', tall: 'c', typed: 'd' };

/** Counts letters as wide as half their size and keeps what is written where. */
function fakeContext() {
  const texts: { text: string; x: number }[] = [];
  let depth = 0;
  const own = {
    font: '',
    save: () => (depth += 1),
    restore: () => (depth -= 1),
    measureText: (text: string) => ({
      width: (text.length * Number(/(\S+)px/.exec(own.font)![1])) / 2,
    }),
    fillText: (text: string, x: number) => texts.push({ text, x }),
  };
  const ctx = new Proxy(own as Record<string, unknown>, {
    get: (target, key: string) => target[key] ?? (() => undefined),
    set: (target, key: string, value) => ((target[key] = value), true),
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, depth: () => depth };
}

function draw(style: SubtitleLook['style'], text: string, time: number, size = 1) {
  const fake = fakeContext();
  drawSubtitles(
    fake.ctx,
    {
      width: 1080,
      height: 1920,
      time,
      cues: cuesFromText(text, { start: 1, end: 5 }, style.words),
    },
    { style, accent: '#1D1B84', position: 0.72, size, fonts }
  );
  return fake;
}

describe('drawSubtitles', () => {
  it.each(SUBTITLE_STYLES.map((style) => [style.name, style] as const))('%s', (_, style) => {
    expect(draw(style, 'Aapke ads chal rahe hain', 0.5).texts).toEqual([]);
    const { texts, depth } = draw(style, 'Aapke ads chal rahe hain', 4.9);
    expect(texts.length).toBeGreaterThan(0);
    expect(depth()).toBe(0);
    for (const { x } of draw(style, 'Internationalisation responsibilities everywhere', 4.9, 1.5)
      .texts) {
      expect(Math.abs(x)).toBeLessThan(540);
    }
  });

  it('has a different id for every style', () => {
    expect(new Set(SUBTITLE_STYLES.map(({ id }) => id)).size).toBe(SUBTITLE_STYLES.length);
  });
});

describe('colours', () => {
  it('stay readable with any brand colour', () => {
    expect(readableOn('#FFD93D')).toBe('#0B0B12');
    expect(readableOn('#1D1B84')).toBe('#FFFFFF');
    expect(readableText('#FFD93D')).toBe('#FFD93D');
    expect(readableText('#000000')).toMatch(/^#([89a-f][0-9a-f]){3}$/);
  });
});
