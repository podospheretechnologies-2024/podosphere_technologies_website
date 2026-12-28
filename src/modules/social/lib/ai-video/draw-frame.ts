import type { AiPresenter } from '../../config/ai-presenters';
import type { MouthFrame } from './analyze-voice';
import type { CaptionCue } from './captions';
import { drawPresenter, PRESENTER_BOX } from './draw-presenter';

type Ctx = CanvasRenderingContext2D;

export type VideoShape = 'portrait' | 'landscape';

export const VIDEO_SIZES: Record<VideoShape, { width: number; height: number }> = {
  portrait: { width: 1080, height: 1920 },
  landscape: { width: 1920, height: 1080 },
};

/** Drawn on every video, with no switch to leave it out: India's IT Rules ask for a visible label. */
export const AI_LABEL = 'AI-generated video';

export interface VideoLook {
  shape: VideoShape;
  primary: string;
  /** Text on the primary colour. */
  onPrimary: string;
  dark: string;
  light: string;
  brandName: string;
  /** `*word*` is written in the primary colour. */
  headline: string;
  presenter: AiPresenter | null;
  /** CSS font list. */
  font: string;
}

export interface VideoFrameInput {
  look: VideoLook;
  time: number;
  mouth: MouthFrame;
  captions: CaptionCue[];
  /** Picture or video frame behind everything; without it the brand background is drawn. */
  backdrop: { image: CanvasImageSource; width: number; height: number } | null;
}

/** For Hindi letters the page's own font lacks: the ones that come with Android, Windows and Apple. */
export const DEVANAGARI_FONTS = '"Noto Sans Devanagari", "Nirmala UI", "Kohinoor Devanagari", sans-serif';

interface HeadlineWord {
  text: string;
  highlight: boolean;
}

/** `Naya *system* 2027` → words with their highlight. */
export function parseHeadline(headline: string): HeadlineWord[] {
  return headline
    .split('*')
    .flatMap((part, index) =>
      part
        .split(/\s+/)
        .filter(Boolean)
        .map((text) => ({ text, highlight: index % 2 === 1 }))
    );
}

function pill(ctx: Ctx, x: number, y: number, width: number, height: number, fill: string) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, height / 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawBackground(ctx: Ctx, input: VideoFrameInput, width: number, height: number) {
  const { look, backdrop, time } = input;
  if (backdrop) {
    // Fill the frame, cut what does not fit.
    const scale = Math.max(width / backdrop.width, height / backdrop.height);
    const w = backdrop.width * scale;
    const h = backdrop.height * scale;
    ctx.drawImage(backdrop.image, (width - w) / 2, (height - h) / 2, w, h);
    if (look.headline) {
      const shade = ctx.createLinearGradient(0, 0, 0, height * 0.45);
      shade.addColorStop(0, 'rgba(8,8,16,0.72)');
      shade.addColorStop(1, 'rgba(8,8,16,0)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, width, height * 0.45);
    }
    return;
  }
  ctx.fillStyle = look.light;
  ctx.fillRect(0, 0, width, height);
  const portrait = look.shape === 'portrait';
  const cx = portrait ? width / 2 : width * 0.74;
  const cy = portrait ? height * 0.66 : height * 0.56;
  const radius = (portrait ? width : height) * 0.47 + Math.sin(time * 1.1) * 8;
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = look.primary;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 1.18, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  const disc = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
  disc.addColorStop(0, look.primary);
  disc.addColorStop(1, look.dark);
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
}

function layoutWords(ctx: Ctx, words: HeadlineWord[], maxWidth: number): HeadlineWord[][] {
  const lines: HeadlineWord[][] = [];
  let line: HeadlineWord[] = [];
  const widthOf = (entries: HeadlineWord[]) =>
    ctx.measureText(entries.map((entry) => entry.text).join(' ')).width;
  for (const word of words) {
    if (line.length > 0 && widthOf([...line, word]) > maxWidth) {
      lines.push(line);
      line = [];
    }
    line.push(word);
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

function drawHeadline(ctx: Ctx, input: VideoFrameInput, box: { x: number; y: number; width: number }) {
  const { look, backdrop, time } = input;
  const words = parseHeadline(look.headline);
  if (words.length === 0) return;
  let size = 104;
  let lines: HeadlineWord[][];
  do {
    size -= 4;
    ctx.font = `800 ${size}px ${look.font}`;
    lines = layoutWords(ctx, words, box.width);
  } while (
    size > 56 &&
    (lines.length > 3 || lines.some((line) => line.some((w) => ctx.measureText(w.text).width > box.width)))
  );
  const enter = Math.min(1, time / 0.5);
  const ease = 1 - Math.pow(1 - enter, 3);
  ctx.save();
  ctx.globalAlpha = ease;
  ctx.translate(0, (1 - ease) * 40);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const space = ctx.measureText(' ').width;
  lines.forEach((line, row) => {
    let x = box.x;
    const y = box.y + size + row * size * 1.14;
    for (const word of line) {
      const width = ctx.measureText(word.text).width;
      if (word.highlight && backdrop) {
        // On a picture the colour alone may not be readable.
        ctx.beginPath();
        ctx.roundRect(x - 12, y - size * 0.86, width + 24, size * 1.12, 16);
        ctx.fillStyle = look.primary;
        ctx.fill();
        ctx.fillStyle = look.onPrimary;
      } else {
        ctx.fillStyle = word.highlight ? look.primary : backdrop ? '#FFFFFF' : look.dark;
      }
      ctx.fillText(word.text, x, y);
      x += width + space;
    }
  });
  ctx.restore();
}

function drawCaption(ctx: Ctx, input: VideoFrameInput, centre: number, y: number, maxWidth: number) {
  const { look, captions, time } = input;
  const cue = captions.find((entry) => time >= entry.start && time < entry.end);
  if (!cue) return;
  let size = 66;
  ctx.font = `700 ${size}px ${look.font}`;
  while (size > 34 && ctx.measureText(cue.text).width > maxWidth - 80) {
    size -= 2;
    ctx.font = `700 ${size}px ${look.font}`;
  }
  const width = ctx.measureText(cue.text).width + 80;
  const height = size * 1.9;
  const pop = Math.min(1, (time - cue.start) / 0.12);
  const scale = 0.94 + pop * 0.06;
  ctx.save();
  ctx.translate(centre, y);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.roundRect(-width / 2, -height / 2, width, height, 28);
  ctx.fillStyle = look.dark;
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(cue.text, 0, size * 0.06);
  ctx.restore();
}

function drawTopRow(ctx: Ctx, input: VideoFrameInput, x: number, y: number, right: number) {
  const { look, backdrop } = input;
  ctx.textBaseline = 'middle';
  ctx.font = `700 34px ${look.font}`;
  ctx.textAlign = 'left';
  const label = ctx.measureText(AI_LABEL).width;
  pill(ctx, x, y, label + 56, 66, 'rgba(8,8,16,0.86)');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(AI_LABEL, x + 28, y + 35);
  if (look.brandName) {
    ctx.textAlign = 'right';
    ctx.fillStyle = backdrop ? '#FFFFFF' : look.dark;
    let size = 38;
    ctx.font = `800 ${size}px ${look.font}`;
    while (size > 22 && ctx.measureText(look.brandName).width > right - x - label - 96) {
      size -= 2;
      ctx.font = `800 ${size}px ${look.font}`;
    }
    ctx.fillText(look.brandName, right, y + 35);
  }
}

/** One frame of the finished video. The same function makes the preview and the saved file. */
export function drawVideoFrame(ctx: Ctx, input: VideoFrameInput) {
  const { look, time, mouth } = input;
  const { width, height } = VIDEO_SIZES[look.shape];
  const portrait = look.shape === 'portrait';

  ctx.clearRect(0, 0, width, height);
  drawBackground(ctx, input, width, height);

  if (look.presenter) {
    const box = portrait ? 1080 : 960;
    const left = portrait ? (width - box) / 2 : width * 0.74 - box / 2;
    // Instagram and YouTube cover the lowest part of a reel, so the shoulders go down to the edge.
    const top = portrait ? height - box - 130 : height - box;
    ctx.save();
    ctx.translate(left, top);
    ctx.scale(box / PRESENTER_BOX, box / PRESENTER_BOX);
    drawPresenter(ctx, look.presenter, { time, mouth });
    ctx.restore();
    if (portrait) {
      ctx.fillStyle = look.presenter.look.jacketShade;
      ctx.fillRect(left + 0.09 * box, height - 131, 0.82 * box, 131);
    }
  }

  if (portrait) {
    drawTopRow(ctx, input, 64, 232, width - 64);
    drawHeadline(ctx, input, { x: 64, y: 340, width: width - 128 });
    drawCaption(ctx, input, width / 2, 1540, width - 96);
  } else {
    drawTopRow(ctx, input, 80, 64, look.presenter ? width * 0.5 : width - 80);
    drawHeadline(ctx, input, {
      x: 80,
      y: 220,
      width: look.presenter ? width * 0.43 : width - 160,
    });
    drawCaption(ctx, input, look.presenter ? width * 0.27 : width / 2, 940, width * 0.5);
  }
}
