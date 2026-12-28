import type { SubtitleFont, SubtitlePaint, SubtitleStyle } from '../../config/subtitle-styles';
import { cueAt, type SubtitleCue, type SubtitleWord } from './subtitles';

type Ctx = CanvasRenderingContext2D;

export interface SubtitleLook {
  style: SubtitleStyle;
  /** #RRGGBB */
  accent: string;
  /** Middle of the subtitles, as a share of the height of the video. */
  position: number;
  /** 1 is the size of the style. */
  size: number;
  /** CSS font lists. */
  fonts: Record<SubtitleFont, string>;
}

const BASE_WIDTH = 1080;
/** Instagram and Facebook put their buttons on the right side of a reel. */
const TEXT_WIDTH = 0.84;
const LINE_HEIGHT = 1.24;
const MAX_LINES = 2;

export function isHexColour(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

function channels(hex: string): number[] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
}

/** 0 for black, 1 for white, as WCAG measures it. */
function brightness(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Black or white, whichever is easier to read on the colour. */
export function readableOn(hex: string): string {
  return brightness(hex) > 0.3 ? '#0B0B12' : '#FFFFFF';
}

/** A dark brand colour gets lighter until letters in it can be read on a dark outline or picture. */
export function readableText(hex: string): string {
  let colour = hex;
  while (brightness(colour) < 0.25) {
    const lighter = channels(colour).map((value) => Math.ceil(value + (255 - value) * 0.15));
    colour = `#${lighter.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
  }
  return colour;
}

export function subtitleFont(look: SubtitleLook, size: number): string {
  return `${look.style.weight} ${size}px ${look.fonts[look.style.font]}`;
}

interface PlacedWord {
  word: SubtitleWord;
  text: string;
  width: number;
  /** From the left end of its line. */
  x: number;
  /** Position in the subtitle. */
  index: number;
}
interface Line {
  words: PlacedWord[];
  width: number;
}

function layOut(ctx: Ctx, words: SubtitleWord[], look: SubtitleLook, maxWidth: number): Line[] {
  // Outlines and boxes around a word need some room.
  const space =
    ctx.measureText(' ').width * (look.style.spoken?.box ? 1.7 : look.style.stroke ? 1.3 : 1);
  const measured = words.map((word, index) => {
    const text = look.style.uppercase ? word.text.toLocaleUpperCase() : word.text;
    return { word, text, index, width: ctx.measureText(text).width };
  });
  const widthOf = (from: number, to: number) =>
    measured.slice(from, to).reduce((sum, { width }) => sum + width + space, -space);
  const makeLine = (from: number, to: number): Line => {
    let x = 0;
    const placed = measured.slice(from, to).map((entry) => {
      const at = x;
      x += entry.width + space;
      return { ...entry, x: at };
    });
    return { words: placed, width: Math.max(0, x - space) };
  };
  const count = measured.length;
  if (widthOf(0, count) <= maxWidth) return [makeLine(0, count)];
  // Two lines of about the same length look better than a full one with one word under it.
  let best = 1;
  for (let split = 1; split < count; split++) {
    const longest = Math.max(widthOf(0, split), widthOf(split, count));
    if (longest < Math.max(widthOf(0, best), widthOf(best, count))) best = split;
  }
  return count > 1 ? [makeLine(0, best), makeLine(best, count)] : [makeLine(0, count)];
}

function easeOut(share: number): number {
  return 1 - (1 - Math.min(1, Math.max(0, share))) ** 3;
}

function letters(text: string): string[] {
  // By what people see as one letter: a Hindi sign never stands without its letter.
  return typeof Intl.Segmenter === 'undefined'
    ? [...text]
    : [...new Intl.Segmenter('hi', { granularity: 'grapheme' }).segment(text)].map(
        ({ segment }) => segment
      );
}

/** Draws the subtitle of this moment. The preview, the style list and the saved file all use it. */
export function drawSubtitles(
  ctx: Ctx,
  frame: { width: number; height: number; time: number; cues: SubtitleCue[] },
  look: SubtitleLook
): void {
  const { width, height, time } = frame;
  const cue = cueAt(frame.cues, time);
  if (!cue || cue.words.length === 0) return;
  const { style, accent } = look;
  const paint = (value: SubtitlePaint): string =>
    value === 'accent' ? accent : value === 'onAccent' ? readableOn(accent) : value;
  const paintText = (value: SubtitlePaint): string =>
    value === 'accent' ? readableText(accent) : paint(value);

  // A wide video is as high as a reel is wide, so both get letters of the same size.
  const unit = Math.min(width, height) / BASE_WIDTH;
  const maxWidth = Math.min(width * TEXT_WIDTH, BASE_WIDTH * unit * 1.25);
  let size = style.size * look.size * unit;
  ctx.save();
  ctx.font = subtitleFont(look, size);
  let lines = layOut(ctx, cue.words, look, maxWidth);
  for (
    let tries = 0;
    tries < 12 && (lines.length > MAX_LINES || lines.some((line) => line.width > maxWidth));
    tries++
  ) {
    size *= 0.9;
    ctx.font = subtitleFont(look, size);
    lines = layOut(ctx, cue.words, look, maxWidth);
  }
  const scale = size / style.size;
  const lineHeight = size * (style.box?.around === 'line' ? 1.5 : LINE_HEIGHT);
  const blockHeight = lines.length * lineHeight;
  const blockWidth = Math.max(...lines.map((line) => line.width));
  const padX = size * (style.box?.tab ? 0.5 : 0.42);
  const padY = size * 0.26;

  const age = time - cue.start;
  let grow = 1;
  let rise = 0;
  if (style.enter === 'pop') {
    const share = Math.min(1, age / 0.18);
    grow = share < 1 ? 0.72 + 0.28 * easeOut(share) + 0.06 * Math.sin(share * Math.PI) : 1;
  } else if (style.enter === 'rise') {
    rise = (1 - easeOut(age / 0.25)) * size * 0.6;
  }
  if (style.enter) ctx.globalAlpha = easeOut(age / 0.12);

  // Keeps big letters on the picture, wherever the slider is.
  const half = blockHeight / 2 + padY;
  const centre = Math.min(height - half, Math.max(half, height * look.position));
  ctx.translate(width / 2, centre + rise);
  ctx.rotate(((style.tilt ?? 0) * Math.PI) / 180);
  ctx.scale(grow, grow);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';

  const shown = (word: SubtitleWord) => !style.reveal || time >= word.start;
  const left = (line: Line) => -line.width / 2;
  const top = (row: number) => -blockHeight / 2 + row * lineHeight;
  const baseline = (row: number) => top(row) + lineHeight / 2 + size * 0.35;

  if (style.box) {
    const { box } = style;
    ctx.fillStyle = paint(box.fill);
    if (box.around === 'all') {
      const tab = box.tab ? size * 0.22 : 0;
      const x = -blockWidth / 2 - padX - tab;
      const y = -blockHeight / 2 - padY;
      const w = blockWidth + 2 * padX + tab;
      const h = blockHeight + 2 * padY;
      const radius = Math.min(box.radius * scale, h / 2);
      if (box.hardShadow) {
        ctx.fillStyle = paint(box.hardShadow);
        ctx.beginPath();
        ctx.roundRect(x + 10 * scale, y + 10 * scale, w, h, radius);
        ctx.fill();
        ctx.fillStyle = paint(box.fill);
      }
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, radius);
      if (box.tail) {
        ctx.moveTo(x + radius * 0.9, y + h - 2);
        ctx.lineTo(x + radius * 0.55, y + h + size * 0.42);
        ctx.lineTo(x + radius * 1.9, y + h - 2);
      }
      ctx.fill();
      if (box.tab) {
        ctx.fillStyle = paint(box.tab);
        ctx.fillRect(x, y, tab, h);
      }
    } else {
      lines.forEach((line, row) => {
        const visible = line.words.filter(({ word }) => shown(word)).at(-1);
        if (!visible) return;
        // While words are still to come, the box grows with them.
        const w = (style.reveal ? visible.x + visible.width : line.width) + 2 * padX;
        const x = left(line) - padX;
        const y = top(row) - (box.slant ? 0 : size * 0.02);
        const h = lineHeight + size * 0.04;
        ctx.beginPath();
        if (box.slant) {
          const lean = size * 0.16;
          ctx.moveTo(x + lean, y + size * 0.18);
          ctx.lineTo(x + w + lean, y + size * 0.1);
          ctx.lineTo(x + w - lean, y + h - size * 0.12);
          ctx.lineTo(x - lean, y + h - size * 0.18);
          ctx.closePath();
        } else {
          ctx.roundRect(x, y, w, h, box.radius * scale);
        }
        ctx.fill();
      });
    }
  }

  // The last word that has started stays the spoken one during a short pause.
  let spoken = -1;
  cue.words.forEach((word, index) => {
    if (time >= word.start) spoken = index;
  });
  const longest = cue.words.reduce(
    (best, word, index) => (word.text.length > cue.words[best].text.length ? index : best),
    0
  );
  const colourOf = (entry: PlacedWord, row: number): string => {
    if (entry.index === spoken && style.spoken?.colour) return paintText(style.spoken.colour);
    if (style.keyword && cue.words.length > 1 && entry.index === longest) {
      return paintText(style.keyword);
    }
    if (style.secondLine && row === 1) return paintText(style.secondLine);
    return paintText(style.colour);
  };
  const forWords = (draw: (entry: PlacedWord, x: number, y: number, row: number) => void) =>
    lines.forEach((line, row) =>
      line.words.forEach((entry) => {
        if (!shown(entry.word)) return;
        const x = left(line) + entry.x;
        const y = baseline(row);
        const bigger = entry.index === spoken ? (style.spoken?.grow ?? 1) : 1;
        if (bigger === 1) {
          draw(entry, x, y, row);
          return;
        }
        ctx.save();
        ctx.translate(x + entry.width / 2, y - size * 0.3);
        ctx.scale(bigger, bigger);
        draw(entry, -entry.width / 2, size * 0.3, row);
        ctx.restore();
      })
    );
  const textNow = ({ word, text }: PlacedWord): string => {
    if (style.reveal !== 'letter') return text;
    const all = letters(text);
    const share = (time - word.start) / Math.max(0.05, (word.end - word.start) * 0.9);
    return all.slice(0, Math.ceil(all.length * Math.min(1, share))).join('');
  };

  if (style.spoken?.box || style.spoken?.line) {
    const { box, line } = style.spoken;
    forWords((entry, x, y) => {
      if (entry.index !== spoken) return;
      ctx.beginPath();
      if (box) {
        ctx.fillStyle = paint(box);
        ctx.roundRect(
          x - size * 0.16,
          y - size * 0.96,
          entry.width + size * 0.32,
          size * 1.28,
          size * 0.2
        );
      } else if (line) {
        ctx.fillStyle = paintText(line);
        ctx.roundRect(x, y + size * 0.26, entry.width, size * 0.11, size * 0.055);
      }
      ctx.fill();
    });
  }

  if (style.softShadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = 14 * scale;
    ctx.shadowOffsetY = 3 * scale;
  }
  if (style.glow) {
    ctx.shadowColor = paint(style.glow);
    ctx.shadowBlur = 34 * scale;
  }
  if (style.stroke) {
    ctx.strokeStyle = paint(style.stroke.colour);
    ctx.lineWidth = style.stroke.width * scale;
    // All outlines first, so no outline covers the word next to it.
    forWords((entry, x, y) => {
      if (style.spoken?.box && entry.index === spoken) return;
      ctx.strokeText(textNow(entry), x, y);
    });
  }
  // A glow needs a few layers to look like light.
  for (let layer = style.glow || style.softShadow ? 2 : 1; layer > 0; layer--) {
    forWords((entry, x, y, row) => {
      ctx.fillStyle = colourOf(entry, row);
      ctx.fillText(textNow(entry), x, y);
    });
  }
  if (style.sweep) {
    const sweep = paintText(style.sweep);
    forWords((entry, x, y) => {
      const { start, end } = entry.word;
      const share = Math.min(1, (time - start) / Math.max(0.05, end - start));
      if (share <= 0) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y - size * 1.2, entry.width * share, size * 1.7);
      ctx.clip();
      ctx.fillStyle = sweep;
      ctx.fillText(entry.text, x, y);
      ctx.restore();
    });
  }
  ctx.restore();
}
