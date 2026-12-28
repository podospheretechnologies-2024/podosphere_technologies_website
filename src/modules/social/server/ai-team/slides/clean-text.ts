import 'server-only';
import { slideFont } from './fonts';

export interface CleanText {
  /** What can be drawn, with single spaces. */
  text: string;
  /** Letters and emoji that the font does not have, each once. */
  missing: string[];
}

/** Far more than any slide can hold; the rest is never looked at, so a huge text stays fast. */
const MAX_LENGTH = 1500;

/** Drawn by us (see shape-text.ts), because the font has no arrows. */
export const ARROWS = '→←';
const LOOKALIKES: Record<string, string> = {
  '\u2010': '-',
  '\u2011': '-',
  '\u2212': '–',
  '⟶': '→',
  '➔': '→',
  '➜': '→',
  '➝': '→',
  '➞': '→',
  '➡': '→',
  '⟵': '←',
  '⬅': '←',
};

const DEVANAGARI = /\p{Script=Devanagari}/u;
const JOINER = /[\u200C\u200D]/;
// Zero-width letters, direction marks, control codes, variation selectors, halves of a pair, private letters.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\uFE00-\uFE0F]/u;

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

export function splitGraphemes(text: string): string[] {
  return Array.from(graphemes.segment(text), (part) => part.segment);
}

function canDraw(letter: string): boolean {
  return ARROWS.includes(letter) || slideFont(700).hasGlyphForCodePoint(letter.codePointAt(0)!);
}

/** Bold or wide "fancy" letters from social posts become plain ones. */
function plainForm(letter: string): string | null {
  const known = LOOKALIKES[letter];
  if (known) return known;
  const plain = letter.normalize('NFKC');
  return plain !== letter && [...plain].every(canDraw) ? plain : null;
}

export function cleanText(value: string | null | undefined): CleanText {
  const source = String(value ?? '')
    .slice(0, MAX_LENGTH)
    .replace(/\s+/g, ' ')
    .normalize('NFC');
  const missing = new Set<string>();
  let text = '';

  for (const cluster of splitGraphemes(source)) {
    const isDevanagari = DEVANAGARI.test(cluster);
    for (const letter of cluster) {
      if (JOINER.test(letter)) {
        // In Hindi these choose between a joined and a half letter; elsewhere they are invisible.
        if (isDevanagari) text += letter;
        continue;
      }
      if (INVISIBLE.test(letter)) continue;
      if (canDraw(letter)) {
        text += letter;
        continue;
      }
      const plain = plainForm(letter);
      if (plain !== null) {
        text += plain;
        continue;
      }
      // A family or a flag is several signs but one picture for the reader.
      missing.add(/\p{Extended_Pictographic}|\p{RI}/u.test(cluster) ? cluster : letter);
    }
  }
  return { text: text.replace(/\s+/g, ' ').trim(), missing: [...missing] };
}
