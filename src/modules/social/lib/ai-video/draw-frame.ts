import type { AiPresenter } from '../../config/ai-presenters';
import type { MouthFrame } from './analyze-voice';
import { sentencesBefore, wordAt, type CaptionCue } from './captions';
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
  /** What to do next, on a card at the end. Empty = no card. */
  closing: string;
  /** CSS font list. */
  font: string;
}

export interface Picture {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export interface VideoFrameInput {
  look: VideoLook;
  time: number;
  /** Length of the whole video. */
  seconds: number;
  mouth: MouthFrame;
  captions: CaptionCue[];
  /** Picture or video frame behind everything; without it the brand background is drawn. */
  backdrop: Picture | null;
  /** The real-looking presenter, who then fills the frame; `backdrop` is shown in between. */
  person: Picture | null;
}

/** The card at the end stays this long; the voice is over by then. */
export const CLOSING_SECONDS = 2;
/** With a presenter who fills the frame the headline is a hook: it makes room for the captions. */
const HOOK_SECONDS = 3.2;
const HOOK_FADE_SECONDS = 0.3;
/** The part of the spoken time in which the background picture is shown instead of the presenter. */
const CUTAWAY = { from: 0.4, to: 0.62 };
/** Where the face is in a presenter photo, as a share of its height. */
const FACE_HEIGHT = 0.4;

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

/** Fills the box and cuts what does not fit; `focus` is the height that stays in view. */
function drawCover(
  ctx: Ctx,
  picture: Picture,
  box: { x: number; y: number; width: number; height: number },
  { zoom = 1, focus = 0.5 }: { zoom?: number; focus?: number } = {}
) {
  const scale = Math.max(box.width / picture.width, box.height / picture.height) * zoom;
  const w = picture.width * scale;
  const h = picture.height * scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.width, box.height);
  ctx.clip();
  ctx.drawImage(
    picture.image,
    box.x + (box.width - w) / 2,
    box.y + (box.height - h) * focus,
    w,
    h
  );
  ctx.restore();
}

function spokenSeconds({ look, seconds }: VideoFrameInput): number {
  return seconds - (look.closing ? CLOSING_SECONDS : 0);
}

function drawPerson(ctx: Ctx, input: VideoFrameInput, width: number, height: number) {
  const { look, person, backdrop, captions, time } = input;
  if (!person) return;
  const portrait = look.shape === 'portrait';
  const box = portrait
    ? { x: 0, y: 0, width, height }
    : { x: width * 0.55, y: 0, width: width * 0.45, height };
  const spoken = time / spokenSeconds(input);
  if (backdrop && spoken >= CUTAWAY.from && spoken < CUTAWAY.to) {
    drawCover(ctx, backdrop, box, { zoom: 1 + (spoken - CUTAWAY.from) * 0.4 });
  } else {
    // Closer after every second sentence, as if it were cut, and always a little on the move.
    const close = sentencesBefore(captions, time) % 2 === 1 ? 1.12 : 1;
    drawCover(ctx, person, box, { zoom: close + 0.03 * Math.min(1, spoken), focus: FACE_HEIGHT });
  }
  if (!portrait) return;
  const shade = ctx.createLinearGradient(0, height * 0.5, 0, height);
  shade.addColorStop(0, 'rgba(8,8,16,0)');
  shade.addColorStop(1, 'rgba(8,8,16,0.82)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, height * 0.5, width, height * 0.5);
}

function drawBackground(ctx: Ctx, input: VideoFrameInput, width: number, height: number) {
  const { look, backdrop, person, time } = input;
  if (person) {
    ctx.fillStyle = look.light;
    ctx.fillRect(0, 0, width, height);
    drawPerson(ctx, input, width, height);
    return;
  }
  if (backdrop) {
    drawCover(ctx, backdrop, { x: 0, y: 0, width, height });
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

/** `y` is the top of the headline, or its lowest line with `fromBottom`. */
function drawHeadline(
  ctx: Ctx,
  input: VideoFrameInput,
  box: { x: number; y: number; width: number; fromBottom?: boolean; hook?: boolean }
) {
  const { look, time } = input;
  const onPicture = input.person ? box.hook === true : input.backdrop !== null;
  if (box.hook && time > HOOK_SECONDS) return;
  const words = parseHeadline(look.headline);
  if (words.length === 0) return;
  let size = box.hook ? 88 : 104;
  let lines: HeadlineWord[][];
  do {
    size -= 4;
    ctx.font = `800 ${size}px ${look.font}`;
    lines = layoutWords(ctx, words, box.width);
  } while (
    size > 56 &&
    (lines.length > (box.hook ? 2 : 3) || lines.some((line) => line.some((w) => ctx.measureText(w.text).width > box.width)))
  );
  const enter = Math.min(1, time / 0.5);
  const ease = 1 - Math.pow(1 - enter, 3);
  ctx.save();
  ctx.globalAlpha = box.hook
    ? Math.min(ease, (HOOK_SECONDS - time) / HOOK_FADE_SECONDS)
    : ease;
  ctx.translate(0, (1 - ease) * 40);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const space = ctx.measureText(' ').width;
  const first = box.fromBottom ? box.y - (lines.length - 1) * size * 1.14 : box.y + size;
  lines.forEach((line, row) => {
    let x = box.x;
    const y = first + row * size * 1.14;
    for (const word of line) {
      const width = ctx.measureText(word.text).width;
      if (word.highlight && onPicture) {
        // On a picture the colour alone may not be readable.
        ctx.beginPath();
        ctx.roundRect(x - 12, y - size * 0.86, width + 24, size * 1.12, 16);
        ctx.fillStyle = look.primary;
        ctx.fill();
        ctx.fillStyle = look.onPrimary;
      } else {
        ctx.fillStyle = word.highlight ? look.primary : onPicture ? '#FFFFFF' : look.dark;
        if (box.hook) {
          // The wall behind the presenter can be white.
          ctx.lineJoin = 'round';
          ctx.strokeStyle = look.dark;
          ctx.lineWidth = size * 0.2;
          ctx.strokeText(word.text, x, y);
        }
      }
      ctx.fillText(word.text, x, y);
      x += width + space;
    }
  });
  ctx.restore();
}

/** Up to two lines of big words; the one being said stands on the brand colour. */
function drawCaption(ctx: Ctx, input: VideoFrameInput, centre: number, y: number, maxWidth: number) {
  const { look, captions, time } = input;
  // Next to a presenter in a wide video the words stand on the light brand background.
  const onLight =
    look.shape === 'landscape' &&
    (input.person !== null || (look.presenter !== null && input.backdrop === null));
  const cue = captions.find((entry) => time >= entry.start && time < entry.end);
  if (!cue) return;
  const words = cue.text.split(' ').map((text) => ({ text, highlight: false }));
  words[wordAt(cue, time)].highlight = true;
  let size = 88;
  let lines: HeadlineWord[][];
  do {
    size -= 4;
    ctx.font = `800 ${size}px ${look.font}`;
    lines = layoutWords(ctx, words, maxWidth);
  } while (
    size > 40 &&
    (lines.length > 2 || words.some((word) => ctx.measureText(word.text).width > maxWidth))
  );
  const space = ctx.measureText(' ').width;
  const pop = Math.min(1, (time - cue.start) / 0.12);
  ctx.save();
  ctx.translate(centre, y);
  ctx.scale(0.92 + pop * 0.08, 0.92 + pop * 0.08);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  lines.forEach((line, row) => {
    const widths = line.map((word) => ctx.measureText(word.text).width);
    const total = widths.reduce((sum, width) => sum + width, space * (line.length - 1));
    let x = -total / 2;
    const middle = (row - (lines.length - 1) / 2) * size * 1.34;
    line.forEach((word, index) => {
      if (word.highlight) {
        ctx.beginPath();
        ctx.roundRect(x - 14, middle - size * 0.62, widths[index] + 28, size * 1.24, 18);
        ctx.fillStyle = look.primary;
        ctx.fill();
        ctx.fillStyle = look.onPrimary;
      } else {
        if (!onLight) {
          ctx.strokeStyle = look.dark;
          ctx.lineWidth = size * 0.2;
          ctx.strokeText(word.text, x, middle);
        }
        ctx.fillStyle = onLight ? look.dark : '#FFFFFF';
      }
      ctx.fillText(word.text, x, middle);
      x += widths[index] + space;
    });
  });
  ctx.restore();
}

function fitText(ctx: Ctx, text: string, font: string, from: number, maxWidth: number): number {
  let size = from;
  ctx.font = `800 ${size}px ${font}`;
  while (size > 28 && ctx.measureText(text).width > maxWidth) {
    size -= 2;
    ctx.font = `800 ${size}px ${font}`;
  }
  return size;
}

/** Slides up over the lower part once the voice is done. */
function drawClosing(ctx: Ctx, input: VideoFrameInput, width: number, height: number) {
  const { look, time, seconds } = input;
  const since = time - (seconds - CLOSING_SECONDS);
  if (!look.closing || since < 0) return;
  const ease = 1 - Math.pow(1 - Math.min(1, since / 0.35), 3);
  const cardHeight = height * (look.shape === 'portrait' ? 0.42 : 0.5);
  const top = height - cardHeight * ease;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, top, width, cardHeight + 60, 56);
  ctx.fillStyle = look.primary;
  ctx.fill();
  ctx.fillStyle = look.onPrimary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, look.closing, look.font, 104, width - 160);
  ctx.fillText(look.closing, width / 2, top + cardHeight * 0.34);
  if (look.brandName) {
    fitText(ctx, look.brandName, look.font, 52, width - 160);
    ctx.globalAlpha = 0.85;
    ctx.fillText(look.brandName, width / 2, top + cardHeight * 0.58);
  }
  ctx.restore();
}

function drawTopRow(ctx: Ctx, input: VideoFrameInput, x: number, y: number, right: number) {
  const { look, backdrop, person } = input;
  // Next to a presenter in a wide video the name stands on the light brand background.
  const onPicture = person ? look.shape === 'portrait' : backdrop !== null;
  ctx.textBaseline = 'middle';
  ctx.font = `700 34px ${look.font}`;
  ctx.textAlign = 'left';
  const label = ctx.measureText(AI_LABEL).width;
  pill(ctx, x, y, label + 56, 66, 'rgba(8,8,16,0.86)');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(AI_LABEL, x + 28, y + 35);
  if (look.brandName) {
    ctx.textAlign = 'right';
    ctx.fillStyle = onPicture ? '#FFFFFF' : look.dark;
    let size = 38;
    ctx.font = `800 ${size}px ${look.font}`;
    while (size > 22 && ctx.measureText(look.brandName).width > right - x - label - 96) {
      size -= 2;
      ctx.font = `800 ${size}px ${look.font}`;
    }
    if (person && onPicture) {
      // The wall behind a presenter is light, a picture shown in between can be dark.
      ctx.lineJoin = 'round';
      ctx.strokeStyle = look.dark;
      ctx.lineWidth = size * 0.22;
      ctx.strokeText(look.brandName, right, y + 35);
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
    drawHeadline(
      ctx,
      input,
      input.person
        ? { x: 64, y: 1330, width: width - 128, fromBottom: true, hook: true }
        : { x: 64, y: 340, width: width - 128 }
    );
    drawCaption(ctx, input, width / 2, 1510, width - 128);
  } else {
    const half = look.presenter !== null || input.person !== null;
    drawTopRow(ctx, input, 80, 64, half ? width * 0.5 : width - 80);
    drawHeadline(ctx, input, {
      x: 80,
      y: 220,
      width: half ? width * 0.43 : width - 160,
    });
    drawCaption(ctx, input, half ? width * 0.27 : width / 2, 900, width * 0.46);
  }
  drawClosing(ctx, input, width, height);
}
