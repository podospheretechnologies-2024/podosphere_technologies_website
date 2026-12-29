import 'server-only';
import type { SlideLook } from '../../../config/ai-team';
import { luminance, parseHexColour } from '../../../lib/colour';
import type { BrandVisuals } from '../../media/template-renderer';
import type { MarkStyle } from './shape-text';

/**
 * All colours of a slide. Brand colours come from any client (a yellow, a white, a pastel), so every
 * pair of text and background here is measured, and falls back to white or near black.
 */
export interface SlideTheme {
  bg: string;
  ink: string;
  /** Running text on the background. */
  body: string;
  /** Soft shape on the background; text on it stays readable too. */
  shape: string;
  mark: MarkStyle;
  /** Small label, numbers of the steps and the button. */
  strong: { fill: string; ink: string };
  card: { fill: string; border: string | null; ink: string; body: string; line: string };
  /** Ticks and marks on a card. */
  tick: { fill: string; ink: string };
  shadow: number;
}

export const WHITE = '#FFFFFF';
export const NEAR_BLACK = '#0B0B12';
const WARM_WHITE = '#F7F4EE';
/** WCAG AA: running text, and the large title. */
export const TEXT_CONTRAST = 4.5;
export const TITLE_CONTRAST = 3;

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

export function mix(from: string, to: string, share: number): string {
  const target = channels(to);
  return `#${channels(from)
    .map((value, index) => Math.round(value + (target[index]! - value) * share))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();
}

/** How different two colours look, 0 to about 765. Contrast alone calls yellow and white the same. */
function difference(a: string, b: string): number {
  const [r1, g1, b1] = channels(a) as [number, number, number];
  const [r2, g2, b2] = channels(b) as [number, number, number];
  const red = (r1 + r2) / 2;
  return Math.sqrt(
    (2 + red / 256) * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + (2 + (255 - red) / 256) * (b1 - b2) ** 2
  );
}

/** White when it is readable, else near black, else black (a middle grey needs it). */
export function readableOn(background: string): string {
  if (contrast(WHITE, background) >= TEXT_CONTRAST) return WHITE;
  return contrast(NEAR_BLACK, background) >= TEXT_CONTRAST ? NEAR_BLACK : '#000000';
}

/** The colour moved towards another one, in steps, until it passes; null when it never does. */
function shiftUntil(colour: string, towards: string, passes: (colour: string) => boolean) {
  for (let share = 0; share <= 1; share += 0.06) {
    const candidate = mix(colour, towards, share);
    if (passes(candidate)) return candidate;
  }
  return null;
}

/** Below this a coloured disc or button looks washed out on its background. */
const FILL_DIFFERENCE = 150;
/** Enough for marked words to stand out from the other words of the title. */
const DISTINCT = 120;

function backgroundOf(look: SlideLook, primary: string, accent: string): string {
  if (look === 'brand') return primary;
  if (look === 'light') return WARM_WHITE;
  if (luminance(accent) < 0.025) return accent;
  return mix(NEAR_BLACK, primary, luminance(primary) > 0.5 ? 0.02 : 0.05);
}

/** The background with a breath of another colour: seen, but never louder than the text on it. */
function shapeOf(bg: string, ink: string, towards: string): string {
  const loudest = luminance(bg) > 0.7 ? 1.14 : 1.3;
  for (let share = 0.3; share > 0; share -= 0.02) {
    const tint = mix(bg, towards, share);
    if (contrast(tint, bg) <= loudest && contrast(ink, tint) >= TEXT_CONTRAST) return tint;
  }
  return bg;
}

function markOf(
  look: SlideLook,
  colours: { bg: string; shape: string; ink: string; primary: string; accent: string }
): MarkStyle {
  const { bg, shape, ink, primary, accent } = colours;
  const readable = (colour: string) =>
    contrast(colour, bg) >= TITLE_CONTRAST &&
    contrast(colour, shape) >= TITLE_CONTRAST &&
    difference(colour, ink) >= DISTINCT;
  const wanted = look === 'brand' ? [accent] : [primary, accent];
  for (const colour of wanted) {
    if (readable(colour)) return { kind: 'colour', colour };
    if (look === 'dark' && difference(colour, bg) > 60) {
      // A deep brand colour gets lighter until it can be read on black, and keeps its hue.
      const lighter = shiftUntil(colour, WHITE, (candidate) => contrast(candidate, bg) >= 5.5);
      if (lighter && readable(lighter)) return { kind: 'colour', colour: lighter };
    }
    // Too pale to be a letter colour, but good as a marker pen behind the words.
    if (difference(colour, bg) >= 120 && difference(colour, ink) >= DISTINCT) {
      return { kind: 'box', fill: colour, colour: readableOn(colour) };
    }
  }
  return { kind: 'box', fill: ink, colour: readableOn(ink) };
}

export function slideTheme(look: SlideLook, brand: BrandVisuals): SlideTheme {
  const primary = parseHexColour(brand.primary, NEAR_BLACK);
  const accent = parseHexColour(brand.accent, primary);
  const bg = backgroundOf(look, primary, accent);
  const ink = readableOn(bg);

  const vivid = [primary, accent].find((colour) => difference(colour, bg) >= FILL_DIFFERENCE);
  // Dark ink over a bright colour turns muddy, so there the shape is lighter instead of darker.
  const lighter = ink !== WHITE && difference(bg, WHITE) >= 60;
  const shape = shapeOf(bg, ink, look === 'brand' ? (lighter ? WHITE : ink) : (vivid ?? ink));

  const body =
    shiftUntil(
      mix(ink, bg, 0.16),
      ink,
      (colour) =>
        contrast(colour, bg) >= TEXT_CONTRAST + 0.3 && contrast(colour, shape) >= TEXT_CONTRAST
    ) ?? ink;

  // On the brand colour the strong thing is the opposite of it, or a deep second colour on a pale
  // one; on the other looks it is the brand colour.
  const deepAccent = ink !== WHITE && contrast(accent, bg) >= TEXT_CONTRAST;
  const fill = look === 'brand' ? (deepAccent ? accent : ink) : (vivid ?? ink);
  const strongInk = look === 'brand' && contrast(bg, fill) >= TEXT_CONTRAST ? bg : readableOn(fill);

  const tickFill =
    [primary, accent].find((colour) => difference(colour, WHITE) >= FILL_DIFFERENCE) ?? NEAR_BLACK;
  const paleBg = luminance(bg) > 0.7;

  return {
    bg,
    ink,
    body,
    shape,
    mark: markOf(look, { bg, shape, ink, primary, accent }),
    strong: { fill, ink: strongInk },
    card: {
      fill: WHITE,
      border: paleBg ? mix(bg, NEAR_BLACK, 0.1) : null,
      ink: NEAR_BLACK,
      body: '#4B4B57',
      line: '#E7E6EB',
    },
    tick: { fill: tickFill, ink: readableOn(tickFill) },
    shadow: paleBg ? 0.08 : luminance(bg) < 0.02 ? 0 : 0.2,
  };
}
