import 'server-only';
import { HttpError } from '@/shared/server/http-error';
import type { PictureFormat, ProductLook } from '../../../config/product-post';
import { MAX_STARS, type ReviewLayout } from '../../../config/review-card';
import { reviewerName, reviewSourceLine, type ReviewFacts } from '../../../lib/review-caption';
import { cleanText } from '../../ai-team/slides/clean-text';
import { layoutText, type TextBlock, type TextStyle } from '../../ai-team/slides/shape-text';
import { mix, slideTheme, WHITE, type SlideTheme } from '../../ai-team/slides/theme';
import type { BrandVisuals } from '../../media/template-renderer';
import type { ProductPhoto } from '../product-post/product-photo';
import {
  brandPart,
  coloursOf,
  coloursOnCard,
  fit,
  inner,
  nothing,
  photoSvg,
  PICTURE_FRAMES,
  pictureJpeg,
  SOFT_SCALE,
  stack,
  standOf,
  textPart,
  type Box,
  type Colours,
  type Frame,
  type Part,
  type ProductPicture,
} from '../product-post/product-picture';

export interface ReviewPictureInput extends ReviewFacts {
  /** The words as they stand on the picture; see lib/review-text.ts. */
  text: string;
  /** Only used by the layout "photo". */
  photo: ProductPhoto | null;
  layout: ReviewLayout;
  look: ProductLook;
  format: PictureFormat;
  brand: BrandVisuals;
}

/** Smaller than this is hard to read on a phone. For a feed picture; others scale it. */
const MIN_WORDS_SIZE = 36;

/**
 * The words as the font can write them. A smiley may go, with a warning; a letter may not, or the
 * customer would seem to have said something else.
 */
function writable(text: string, what: string): { text: string; left: string[] } {
  const { missing } = cleanText(text);
  // Without the marks that only turn a sign into a smiley.
  const bare = missing.map((sign) => sign.replace(/[\uFE00-\uFE0F\u20E3]/g, ''));
  if (bare.some((sign) => /[\p{L}\p{M}\p{N}]/u.test(sign))) {
    throw new HttpError(
      422,
      `The picture font writes English and Hindi letters only, so it cannot show ${what}: ${missing.slice(0, 8).join(' ')}`
    );
  }
  let shown = text;
  for (const sign of missing) {
    // "so soft 😍, thank you": the space in front of it goes as well.
    shown = shown
      .split(sign)
      .reduce((start, end) =>
        /^\s*[,.!?;:।]/u.test(end) ? start.trimEnd() + end.trimStart() : start + end
      );
  }
  return { text: cleanText(shown).text, left: missing };
}

/** The largest size at which all of the words fit the place. */
function fitWords(
  text: string,
  style: TextStyle,
  sizes: readonly number[],
  width: number,
  height: number
): TextBlock {
  const clean = cleanText(text);
  let block: TextBlock | null = null;
  for (const size of sizes) {
    block = layoutText(clean, style, Math.round(size), width);
    if (!block.broken && block.height <= height) return block;
  }
  // The smallest size, with as many lines as there is room for.
  const lines = block!.lines.filter(
    (line) => line.y + line.down * block!.size <= height + 1
  ).length;
  return layoutText(clean, style, block!.size, width, { maxLines: Math.max(1, lines) });
}

function starPath(cx: number, cy: number, radius: number): string {
  const points = Array.from({ length: 10 }, (_, index) => {
    const at = (Math.PI / 5) * index - Math.PI / 2;
    const r = index % 2 === 0 ? radius : radius * 0.5;
    return `${(cx + Math.cos(at) * r).toFixed(1)} ${(cy + Math.sin(at) * r).toFixed(1)}`;
  });
  return `M${points.join('L')}Z`;
}

/** As many full stars as the customer gave, and the others empty. Nothing without a rating. */
export function starsPart(rating: number | null, size: number, full: string, empty: string): Part {
  if (!rating) return nothing;
  const gap = size * 0.2;
  // The round corners add half a line on every side.
  const line = size * 0.09;
  const radius = (size - line) / 2;
  return {
    width: size * MAX_STARS + gap * (MAX_STARS - 1),
    height: size,
    draw: (x, y) =>
      Array.from({ length: MAX_STARS }, (_, index) => {
        const colour = index < rating ? full : empty;
        const d = starPath(x + size / 2 + index * (size + gap), y + size * 0.53, radius);
        return `<path data-star="${index < rating ? 'full' : 'empty'}" d="${d}" fill="${colour}" stroke="${colour}" stroke-width="${line.toFixed(1)}" stroke-linejoin="round"/>`;
      }).join(''),
  };
}

/** An opening quote mark, drawn here so that its size is the size of its ink. */
function quoteMark(height: number, colour: string): Part {
  const width = height * 1.18;
  const drop = (x: number, y: number) => {
    const u = height / 100;
    const p = (dx: number, dy: number) => `${(x + dx * u).toFixed(1)} ${(y + dy * u).toFixed(1)}`;
    return `M${p(48, 0)}C${p(18, 10)} ${p(0, 38)} ${p(0, 70)}C${p(0, 89)} ${p(11, 100)} ${p(26, 100)}C${p(40, 100)} ${p(51, 90)} ${p(51, 76)}C${p(51, 62)} ${p(41, 53)} ${p(28, 53)}C${p(26, 53)} ${p(24, 53)} ${p(22, 54)}C${p(25, 38)} ${p(36, 22)} ${p(54, 12)}Z`;
  };
  return {
    width,
    height,
    draw: (x, y) => `<path d="${drop(x, y)}${drop(x + height * 0.63, y)}" fill="${colour}"/>`,
  };
}

interface Scene {
  input: ReviewPictureInput;
  frame: Frame;
  theme: SlideTheme;
  name: string;
  source: string;
  /** The last call counts when it tells whether the review was cut. */
  words: (
    style: Partial<TextStyle>,
    sizes: readonly number[],
    width: number,
    height: number
  ) => TextBlock;
  /** The name of the shop, used when there is no logo, is not all there. */
  nameCut: () => void;
  drawPhoto: (
    ...place: Parameters<typeof photoSvg> extends [unknown, ...infer Rest] ? Rest : never
  ) => Promise<string>;
}

type Compose = (scene: Scene) => Promise<string>;

const WORDS_STYLE: TextStyle = { weight: 600, lineHeight: 1.26, tracking: -0.015, balance: true };

const emptyStar = (background: string, ink: string) => mix(background, ink, 0.2);

/** Name and where the review is from. */
function byline(
  { name, source, frame }: Scene,
  colours: Colours,
  width: number,
  align: 'left' | 'center' = 'left'
): Part {
  const s = frame.scale;
  const line = (text: string, weight: 500 | 600, size: number) =>
    fit(text, { weight, lineHeight: 1.1 }, [size, size * 0.88, size * 0.76], width, 2);
  return stack(
    [
      { part: textPart(line(name, 600, 43 * s), colours.ink), gap: 0 },
      { part: textPart(line(source, 500, 31 * s), colours.body), gap: 10 * s },
    ],
    align,
    width
  );
}

/** The byline with the logo at the other end of the line. */
function withLogo(text: (width: number) => Part, logo: Part, width: number, gap: number): Part {
  const left = text(width - logo.width - gap);
  const height = Math.max(left.height, logo.height);
  return {
    width,
    height,
    draw: (x, y) =>
      left.draw(x, y + (height - left.height) / 2) +
      logo.draw(x + width - logo.width, y + (height - logo.height) / 2),
  };
}

/** The words are the picture: as large as they fit, with a huge quote mark behind them. */
const quote: Compose = async (scene) => {
  const { input, frame, theme, words } = scene;
  const colours = coloursOf(theme, input);
  const width = inner(frame);
  const s = frame.scale;
  const mark = quoteMark(118 * s, colours.accent);
  const stars = starsPart(input.rating, 52 * s, colours.accent, emptyStar(theme.bg, theme.ink));
  const logo = await brandPart(input.brand, theme.bg, colours.ink, 1, { onCut: scene.nameCut });
  const foot = withLogo((room) => byline(scene, colours, room), logo, width, 40 * s);
  const line = 44 * s;
  const footTop = frame.bottom - foot.height;
  const starsHeight = stars.height ? stars.height + 48 * s : 0;
  const top = frame.top + mark.height + 60 * s;
  const room = footTop - line * 2 - starsHeight - top;
  const text = textPart(
    words({}, [128, 116, 107, 98, 88, 80, 73, 67, 61, 56, 51, 47, 43, 39], width, room),
    colours.ink
  );
  // A short review stands a little above the middle, together with its mark and stars.
  const lift = Math.max(0, (room - text.height) * 0.42);
  return (
    `<circle cx="${frame.width}" cy="${(frame.top * 0.4).toFixed(0)}" r="${(frame.width * 0.44).toFixed(0)}" fill="${theme.shape}"/>` +
    mark.draw(frame.left, frame.top + lift) +
    text.draw(frame.left, top + lift) +
    stars.draw(frame.left, top + lift + text.height + 48 * s) +
    `<rect x="${frame.left}" y="${(footTop - line).toFixed(1)}" width="${width}" height="2" fill="${theme.ink}" fill-opacity="0.18"/>` +
    foot.draw(frame.left, footTop)
  );
};

/** The words on a white card, under a photo when there is one. */
const photoCard: Compose = async (scene) => {
  const { input, frame, theme, words, drawPhoto } = scene;
  const { photo, format } = input;
  const colours = coloursOnCard(theme);
  const s = frame.scale;
  const pad = 56 * s;
  // The card may come a little closer to the edge than bare text.
  const left = frame.left - 22;
  const cardWidth = inner(frame) + 44;
  const width = cardWidth - pad * 2;
  const stars = starsPart(input.rating, 44 * s, colours.accent, theme.card.line);
  const mark = quoteMark(60 * s, stars.height ? mix(WHITE, colours.accent, 0.28) : colours.accent);
  const onCard = await brandPart(input.brand, WHITE, colours.ink, 0.85, { onCut: scene.nameCut });
  const head: Part = stars.height
    ? {
        width,
        height: mark.height,
        draw: (x, y) =>
          stars.draw(x, y + (mark.height - stars.height) / 2) +
          mark.draw(x + width - mark.width, y),
      }
    : mark;
  const foot = photo
    ? withLogo((room) => byline(scene, colours, room), onCard, width, 32 * s)
    : byline(scene, colours, width);
  const gaps = [38 * s, 42 * s];
  const fixed = head.height + foot.height + gaps[0] + gaps[1] + pad * 2;
  const cardOf = (text: Part) => {
    const all = stack(
      [
        { part: head, gap: 0 },
        { part: text, gap: gaps[0] },
        { part: foot, gap: gaps[1] },
      ],
      'left',
      width
    );
    const height = all.height + pad * 2;
    return {
      height,
      draw: (top: number) =>
        (theme.shadow
          ? `<rect x="${left}" y="${(top + 16).toFixed(1)}" width="${cardWidth}" height="${height.toFixed(1)}" rx="40" fill="#000000" opacity="${theme.shadow}" filter="url(#soft)"/>`
          : '') +
        `<rect x="${left}" y="${top.toFixed(1)}" width="${cardWidth}" height="${height.toFixed(1)}" rx="40" fill="${WHITE}"/>` +
        all.draw(left + pad, top + pad),
    };
  };

  if (!photo) {
    const logo = await brandPart(input.brand, theme.bg, theme.ink, 1.15, { onCut: scene.nameCut });
    const above = logo.height ? logo.height + 60 * s : 0;
    const room = frame.bottom - frame.top - above - fixed;
    const block = words({ weight: 500 }, [88, 76, 68, 63, 58, 53, 49, 45, 41, 38], width, room);
    const card = cardOf(textPart(block, colours.ink));
    const top = frame.top + (frame.bottom - frame.top - above - card.height) / 2;
    return (
      `<circle cx="0" cy="${frame.height}" r="${(frame.width * 0.62).toFixed(0)}" fill="${theme.shape}"/>` +
      `<circle cx="${frame.width}" cy="0" r="${(frame.width * 0.4).toFixed(0)}" fill="${theme.shape}"/>` +
      logo.draw((frame.width - logo.width) / 2, top) +
      card.draw(top + above)
    );
  }

  const cover = photo.mode === 'cover';
  // The card lies over the end of a photo that fills the picture.
  const overlap = 48 * s;
  const photoTop = cover ? 0 : frame.top;
  const least = (format === 'feed' ? 390 : 480) * (cover ? 1 : 1.12);
  const bottom = format === 'story' ? frame.bottom : frame.bottom + 22;
  const free = bottom - Math.max(photoTop, format === 'story' ? frame.top : 0) - fixed;
  const wordsBeside = (photoHeight: number) =>
    words(
      { weight: 500 },
      [64, 58, 54, 50, 46, 43, 40, 37, MIN_WORDS_SIZE],
      width,
      free - photoHeight
    );
  // A long review takes some of the photo's room before it would be cut.
  let block = wordsBeside(least);
  for (let share = 0.9; block.cut && share > 0.5; share -= 0.1) block = wordsBeside(least * share);
  const card = cardOf(textPart(block, colours.ink));
  const cardTop = bottom - card.height;
  const place: Box = cover
    ? { x: 0, y: 0, width: frame.width, height: cardTop + overlap }
    : {
        x: left,
        y: photoTop,
        width: cardWidth,
        height: cardTop - 32 * s - photoTop,
      };
  return (
    (await drawPhoto(
      place,
      { kind: 'rect', radius: cover ? 0 : 40 },
      cover ? 0 : theme.shadow,
      standOf(theme, input.brand)
    )) + card.draw(cardTop)
  );
};

/** Quiet and centred, with a thin line around it. */
const minimal: Compose = async (scene) => {
  const { input, frame, theme, words } = scene;
  const colours = coloursOf(theme, input);
  const s = frame.scale;
  const edge = input.format === 'story' ? 0 : 40;
  const width = inner(frame) - 96;
  const left = (frame.width - width) / 2;
  const logo = await brandPart(input.brand, theme.bg, colours.ink, 0.95, { onCut: scene.nameCut });
  const stars = starsPart(input.rating, 42 * s, colours.accent, emptyStar(theme.bg, theme.ink));
  const head = stars.height ? stars : quoteMark(56 * s, colours.accent);
  const by = byline(scene, colours, width, 'center');
  const top = frame.top + 48 * s;
  const bottom = frame.bottom - 48 * s - logo.height - 56 * s;
  const gap = 52 * s;
  const room = bottom - top - head.height - by.height - gap * 2;
  const text = textPart(
    words(
      { weight: 500, lineHeight: 1.36, tracking: -0.01 },
      [92, 80, 72, 66, 61, 56, 52, 48, 44, 41, 38],
      width,
      room
    ),
    colours.ink,
    'center',
    width
  );
  const all = stack(
    [
      { part: head, gap: 0 },
      { part: text, gap },
      { part: by, gap },
    ],
    'center',
    width
  );
  const border = edge
    ? `<rect x="${edge}" y="${edge}" width="${frame.width - edge * 2}" height="${frame.height - edge * 2}" rx="26" fill="none" stroke="${theme.ink}" stroke-opacity="0.22" stroke-width="2"/>`
    : '';
  return (
    border +
    all.draw(left, top + (bottom - top - all.height) / 2) +
    logo.draw((frame.width - logo.width) / 2, frame.bottom - 48 * s - logo.height)
  );
};

const LAYOUTS: Record<ReviewLayout, Compose> = { quote, photo: photoCard, minimal };

/** Goes through `queuePicture`: it needs a lot of memory. */
export async function renderReviewPicture(input: ReviewPictureInput): Promise<ProductPicture> {
  const frame = PICTURE_FRAMES[input.format];
  const theme = slideTheme(input.look, input.brand);
  const review = writable(input.text, 'this review');
  if (!review.text) throw new HttpError(422, 'Without its smileys this review has no words.');
  const seen = { cut: false, soft: false, nameCut: false };
  const body = await LAYOUTS[input.layout]({
    input,
    frame,
    theme,
    name: writable(reviewerName(input), 'this name').text,
    source: reviewSourceLine(input),
    words: (style, sizes, width, height) => {
      const block = fitWords(
        review.text,
        { ...WORDS_STYLE, ...style },
        sizes.map((size) => size * frame.scale),
        width,
        height
      );
      seen.cut = block.cut;
      return block;
    },
    nameCut: () => {
      seen.nameCut = true;
    },
    drawPhoto: async (...place) => {
      const { svg, scale } = await photoSvg(input.photo!, ...place);
      seen.soft ||= scale > SOFT_SCALE;
      return svg;
    },
  });
  const warnings: string[] = [];
  if (seen.cut) {
    warnings.push('The review is too long for this picture and ends early. Shorten it in step 1.');
  }
  if (review.left.length > 0) {
    warnings.push(
      `The picture font cannot draw ${review.left.slice(0, 8).join(' ')}${review.left.length > 8 ? ' and more' : ''}, so ${review.left.length === 1 ? 'it is' : 'they are'} left out. The words stay as they are.`
    );
  }
  if (seen.nameCut) {
    warnings.push(
      'The name of the shop is too long for this picture and is cut. Add a logo or a shorter name in the brand kit.'
    );
  }
  if (seen.soft) warnings.push('The photo is small and can look blurry.');
  return { data: await pictureJpeg(frame, theme.bg, body), warnings };
}
