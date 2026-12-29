import 'server-only';
import type { PathCommand } from 'fontkit';
import { ARROWS, splitGraphemes, type CleanText } from './clean-text';
import { slideFont, type FontWeight } from './fonts';

/**
 * Text as measured outlines. The server has no fonts to rely on, so every letter is shaped with
 * fontkit (which joins Hindi letters the right way) and drawn as a path. All sizes of a shape are
 * parts of the font size (em); y grows downwards from the baseline.
 */
interface Shape {
  width: number;
  /** Height of the ink above and below the baseline. */
  up: number;
  down: number;
  commands: PathCommand[];
}

export interface TextStyle {
  weight: FontWeight;
  /** Space between baselines, as a part of the size. */
  lineHeight: number;
  /** Letter spacing in em, for Latin letters only: Hindi letters hang on one unbroken bar. */
  tracking?: number;
  /** Lines of about the same length. */
  balance?: boolean;
}

export interface TextLine {
  words: { shape: Shape; x: number; marked: boolean }[];
  width: number;
  /** Baseline, from the top of the block. */
  y: number;
  up: number;
  down: number;
}

export interface TextBlock {
  size: number;
  lines: TextLine[];
  width: number;
  height: number;
  /** Not all of the text is here. */
  cut: boolean;
  /** A single word was too long for a line and is split. */
  broken: boolean;
  /** The marked words stand on more than one line. */
  markSplit: boolean;
}

export const EMPTY_BLOCK: TextBlock = {
  size: 0,
  lines: [],
  width: 0,
  height: 0,
  cut: false,
  broken: false,
  markSplit: false,
};

const HINDI_RUN = '[\\u0900-\\u097F\\u1CD0-\\u1CFF\\uA8E0-\\uA8FF\\u200C\\u200D]+';
const RUNS = new RegExp(`${HINDI_RUN}|[${ARROWS}]|(?:(?!${HINDI_RUN})[^${ARROWS}])+`, 'gu');
const IS_HINDI = new RegExp(`^${HINDI_RUN}$`, 'u');

const CAP_HEIGHT = 0.7;
const DESCENT = 0.21;
/** Room around marked words when they sit in a coloured box. */
export const MARK_PADDING = 0.12;

const BOXED_LINE_HEIGHT = 1.2;

const CACHE_SIZE = 4000;
const cache = new Map<string, Shape>();

function arrow(pointsLeft: boolean): Shape {
  // Shaft and head as one outline, in the middle of the small letters.
  const points: [number, number][] = [
    [0.08, -0.235],
    [0.66, -0.235],
    [0.47, -0.05],
    [0.555, 0.035],
    [0.875, -0.285],
    [0.555, -0.605],
    [0.47, -0.52],
    [0.66, -0.335],
    [0.08, -0.335],
  ];
  const commands: PathCommand[] = points.map(([x, y], index) => ({
    command: index === 0 ? 'moveTo' : 'lineTo',
    args: [pointsLeft ? 0.955 - x : x, y],
  }));
  commands.push({ command: 'closePath', args: [] });
  return { width: 0.955, up: 0.605, down: 0.035, commands };
}

function shapeWord(word: string, weight: FontWeight, tracking: number): Shape {
  const key = `${weight}|${tracking}|${word}`;
  const known = cache.get(key);
  if (known) return known;

  const font = slideFont(weight);
  const shape: Shape = { width: 0, up: 0, down: 0, commands: [] };
  for (const [run] of word.matchAll(RUNS)) {
    if (ARROWS.includes(run)) {
      const drawn = arrow(run === '←');
      for (const { command, args } of drawn.commands) {
        shape.commands.push({
          command,
          args: args.map((value, index) => (index % 2 === 0 ? value + shape.width : value)),
        });
      }
      shape.width += drawn.width;
      shape.up = Math.max(shape.up, drawn.up);
      shape.down = Math.max(shape.down, drawn.down);
      continue;
    }
    const spacing = IS_HINDI.test(run) ? 0 : tracking;
    let glyphRun;
    try {
      glyphRun = font.layout(run);
    } catch {
      // A sequence of signs that is no real word; a slide without it is better than no slide.
      continue;
    }
    glyphRun.glyphs.forEach((glyph, index) => {
      const position = glyphRun.positions[index]!;
      const left = shape.width + position.xOffset / font.unitsPerEm;
      for (const { command, args } of glyph.path.commands) {
        const placed = args.map((value, at) =>
          at % 2 === 0
            ? left + value / font.unitsPerEm
            : -(value + position.yOffset) / font.unitsPerEm
        );
        placed.forEach((value, at) => {
          if (at % 2 === 0) return;
          shape.up = Math.max(shape.up, -value);
          shape.down = Math.max(shape.down, value);
        });
        shape.commands.push({ command, args: placed });
      }
      shape.width += position.xAdvance / font.unitsPerEm + (position.xAdvance > 0 ? spacing : 0);
    });
  }

  if (cache.size >= CACHE_SIZE) cache.clear();
  cache.set(key, shape);
  return shape;
}

const bare = (word: string) =>
  word.toLowerCase().replace(/^[^\p{L}\p{M}\p{N}₹$€£%]+|[^\p{L}\p{M}\p{N}₹$€£%]+$/gu, '');

/** Which words of the title are the highlight. All false when it is not in the title. */
export function markWords(title: string, highlight: string): boolean[] {
  const words = title.split(' ');
  const none = words.map(() => false);
  const wanted = highlight.split(' ').map(bare).filter(Boolean);
  if (wanted.length === 0 || wanted.length >= words.length) return none;
  for (let start = 0; start + wanted.length <= words.length; start += 1) {
    if (wanted.every((word, index) => bare(words[start + index]!) === word)) {
      return words.map((_, index) => index >= start && index < start + wanted.length);
    }
  }
  return none;
}

interface Piece {
  shape: Shape;
  marked: boolean;
}

/** Splits a word that is wider than a line, never inside a joined letter. */
function splitWord(word: string, style: TextStyle, maxWidth: number): Shape[] {
  const parts: Shape[] = [];
  let current = '';
  for (const letter of splitGraphemes(word)) {
    const next = current + letter;
    if (current && shapeWord(next, style.weight, style.tracking ?? 0).width > maxWidth) {
      parts.push(shapeWord(current, style.weight, style.tracking ?? 0));
      current = letter;
    } else {
      current = next;
    }
  }
  if (current) parts.push(shapeWord(current, style.weight, style.tracking ?? 0));
  return parts;
}

function wrap(pieces: Piece[], maxWidth: number, space: number, boxed: boolean): TextLine[] {
  const padding = boxed ? MARK_PADDING : 0;
  const lines: TextLine[] = [];
  let line: TextLine | null = null;
  const marked = pieces.filter((piece) => piece.marked);
  const markWidth =
    marked.reduce((sum, piece) => sum + piece.shape.width + space, -space) + padding * 2;
  // The highlight reads as one thing, so it stays on one line when a line can hold it.
  const keepTogether = marked.length > 1 && markWidth <= maxWidth;
  let inMark = false;
  for (const piece of pieces) {
    const edge = piece.marked ? padding : 0;
    const startsMark = keepTogether && piece.marked && !inMark;
    inMark = piece.marked;
    if (line) {
      const last = line.words[line.words.length - 1]!;
      const between = space + (last.marked !== piece.marked ? padding * 0.9 : 0);
      const x = last.x + last.shape.width + between;
      const needed = startsMark ? markWidth - padding : piece.shape.width + edge;
      // A hair of tolerance: the sums above and here add up in another order.
      if (x + needed <= maxWidth + 1e-6) {
        line.words.push({ shape: piece.shape, x, marked: piece.marked });
        line.width = x + piece.shape.width + edge;
        continue;
      }
    }
    line = {
      words: [{ shape: piece.shape, x: edge, marked: piece.marked }],
      width: piece.shape.width + edge * 2,
      y: 0,
      up: 0,
      down: 0,
    };
    lines.push(line);
  }
  return lines;
}

/** Lays a text out at one size. `maxLines` cuts it and ends it with "…". */
export function layoutText(
  text: CleanText,
  style: TextStyle,
  size: number,
  maxWidth: number,
  options: { maxLines?: number; marks?: boolean[]; boxed?: boolean } = {}
): TextBlock {
  if (!text.text) return EMPTY_BLOCK;
  const { maxLines = Infinity, marks, boxed = false } = options;
  const tracking = style.tracking ?? 0;
  const width = maxWidth / size;
  const space = slideFont(style.weight).layout(' ').positions[0]!.xAdvance / 1000 + tracking;
  // A split word keeps room for the box around it.
  const wordRoom = width - (boxed ? MARK_PADDING * 2 : 0);

  let broken = false;
  const pieces: Piece[] = text.text.split(' ').flatMap((word, index) => {
    const marked = marks?.[index] ?? false;
    const shape = shapeWord(word, style.weight, tracking);
    if (shape.width <= wordRoom) return shape.commands.length ? [{ shape, marked }] : [];
    broken = true;
    return splitWord(word, style, wordRoom).map((part) => ({ shape: part, marked }));
  });
  if (pieces.length === 0) return EMPTY_BLOCK;

  let lines = wrap(pieces, width, space, boxed);
  let cut = false;
  if (lines.length > maxLines) {
    cut = true;
    lines = lines.slice(0, maxLines);
    const end = lines[lines.length - 1]!;
    const dots = shapeWord('…', style.weight, tracking);
    while (end.words.length > 1 && end.width + dots.width > width) {
      end.words.pop();
      const word = end.words[end.words.length - 1]!;
      end.width = word.x + word.shape.width;
    }
    if (end.width + dots.width <= width) {
      end.words.push({ shape: dots, x: end.width, marked: false });
      end.width += dots.width;
    }
  } else if (
    lines.length > 1 &&
    // In a narrow column every line is short, and moving one word makes the others worse.
    (style.balance || (width > 12 && lines[lines.length - 1]!.words.length === 1))
  ) {
    // The narrowest width that needs no extra line. Running text keeps most of its width; it only
    // must not end with one lonely word.
    let low = width * (style.balance ? 0.5 : 0.8);
    let high = width;
    for (let round = 0; round < 9; round += 1) {
      const middle = (low + high) / 2;
      if (wrap(pieces, middle, space, boxed).length <= lines.length) high = middle;
      else low = middle;
    }
    lines = wrap(pieces, high, space, boxed);
  }

  let step = boxed ? Math.max(style.lineHeight, BOXED_LINE_HEIGHT) : style.lineHeight;
  lines.forEach((line, index) => {
    line.up = Math.max(CAP_HEIGHT, ...line.words.map((word) => word.shape.up));
    line.down = Math.max(0, ...line.words.map((word) => word.shape.down));
    // Signs above and below Hindi letters are tall, so the ink decides when it needs more room.
    const before = lines[index - 1];
    if (before) step = Math.max(step, before.down + line.up + (boxed ? 0.14 : 0.04));
  });
  const first = lines[0]!;
  const last = lines[lines.length - 1]!;
  const hasMark = (line: TextLine) => boxed && line.words.some((word) => word.marked);
  const top = first.up + (hasMark(first) ? 0.06 : 0);
  lines.forEach((line, index) => {
    line.y = (top + index * step) * size;
  });
  const markedLines = lines.filter((line) => line.words.some((word) => word.marked)).length;
  return {
    size,
    lines,
    width: Math.max(...lines.map((line) => line.width)) * size,
    height: last.y + Math.max(DESCENT, last.down + (hasMark(last) ? 0.12 : 0)) * size,
    cut,
    broken,
    markSplit: markedLines > 1,
  };
}

const LETTER: Record<PathCommand['command'], string> = {
  moveTo: 'M',
  lineTo: 'L',
  quadraticCurveTo: 'Q',
  bezierCurveTo: 'C',
  closePath: 'Z',
};

export type MarkStyle =
  { kind: 'colour'; colour: string } | { kind: 'box'; fill: string; colour: string };

/** SVG of a block with its top left corner at x, y. */
export function drawText(
  block: TextBlock,
  x: number,
  y: number,
  colour: string,
  options: { mark?: MarkStyle; align?: 'left' | 'center' | 'right'; width?: number } = {}
): string {
  const { mark, align = 'left', width = block.width } = options;
  const { size } = block;
  let boxes = '';
  let plain = '';
  let marked = '';
  for (const line of block.lines) {
    const free = width - line.width * size;
    const left = x + (align === 'right' ? free : align === 'center' ? free / 2 : 0);
    const inMark = line.words.filter((word) => word.marked);
    if (mark?.kind === 'box' && inMark.length > 0) {
      const from = inMark[0]!.x - MARK_PADDING;
      const last = inMark[inMark.length - 1]!;
      const to = last.x + last.shape.width + MARK_PADDING;
      const top = Math.max(0.78, line.up + 0.06);
      const bottom = Math.max(0.24, line.down + 0.04);
      boxes +=
        `<rect x="${(left + from * size).toFixed(1)}" y="${(y + line.y - top * size).toFixed(1)}"` +
        ` width="${((to - from) * size).toFixed(1)}" height="${((top + bottom) * size).toFixed(1)}"` +
        ` rx="${(size * 0.16).toFixed(1)}" fill="${mark.fill}"/>`;
    }
    for (const word of line.words) {
      let d = '';
      for (const { command, args } of word.shape.commands) {
        d += LETTER[command];
        for (let index = 0; index < args.length; index += 2) {
          const px = left + (word.x + args[index]!) * size;
          const py = y + line.y + args[index + 1]! * size;
          d += `${index ? ' ' : ''}${px.toFixed(1)} ${py.toFixed(1)}`;
        }
      }
      if (word.marked && mark) marked += d;
      else plain += d;
    }
  }
  return (
    boxes +
    (plain ? `<path d="${plain}" fill="${colour}"/>` : '') +
    (marked && mark ? `<path d="${marked}" fill="${mark.colour}"/>` : '')
  );
}
