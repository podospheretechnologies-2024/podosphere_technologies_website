import 'server-only';
import sharp from 'sharp';
import type {
  CaptionLanguage,
  PictureFormat,
  ProductLayout,
  ProductLook,
} from '../../../config/product-post';
import { pictureTitle, type ProductCard } from '../../../lib/product-card';
import { luminance } from '../../../lib/colour';
import { cleanText } from '../../ai-team/slides/clean-text';
import type { FontWeight } from '../../ai-team/slides/fonts';
import { slideLogo, type SlideLogo } from '../../ai-team/slides/logo';
import {
  drawText,
  EMPTY_BLOCK,
  layoutText,
  type TextBlock,
  type TextStyle,
} from '../../ai-team/slides/shape-text';
import {
  contrast,
  mix,
  NEAR_BLACK,
  readableOn,
  slideTheme,
  TEXT_CONTRAST,
  TITLE_CONTRAST,
  WHITE,
  type SlideTheme,
} from '../../ai-team/slides/theme';
import type { BrandVisuals } from '../../media/template-renderer';
import type { ProductPhoto } from './product-photo';

/**
 * One product picture. Text heights are measured first and the photo gets the room that is left, so
 * nothing can overlap. The picture of a customer's review (review-card/review-picture.ts) is built
 * from the same parts.
 */
export interface ProductPictureInput {
  card: ProductCard;
  /** A person's own name for the picture, in place of the product's. */
  pictureName?: string | null;
  photo: ProductPhoto | null;
  layout: ProductLayout;
  look: ProductLook;
  format: PictureFormat;
  brand: BrandVisuals;
  coupon?: string | null;
  language?: CaptionLanguage;
}

export interface ProductPicture {
  /** JPEG in the exact size of the format. */
  data: Buffer;
  /** What a person should know before using it, in plain words. */
  warnings: string[];
}

export interface Frame {
  width: number;
  height: number;
  /** Text and logo stay inside these. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Text sizes are written for the feed picture and grow or shrink with this. */
  scale: number;
}

/**
 * Feed: inside the 3:4 crop of the profile grid. Story: free of the account name above and the
 * reply field below, which cover about 250 and 340 pixels.
 */
export const PICTURE_FRAMES: Record<PictureFormat, Frame> = {
  feed: { width: 1080, height: 1350, left: 76, right: 1004, top: 76, bottom: 1274, scale: 1 },
  story: { width: 1080, height: 1920, left: 80, right: 1000, top: 250, bottom: 1580, scale: 1.12 },
  pin: { width: 1000, height: 1500, left: 70, right: 930, top: 72, bottom: 1428, scale: 1.02 },
};

const WORDS: Record<
  CaptionLanguage,
  { off: (percent: number) => string; isNew: string; from: [string, string]; code: string }
> = {
  english: {
    off: (percent) => `${percent}% OFF`,
    isNew: 'NEW IN',
    from: ['From', ''],
    code: 'Use code',
  },
  hindi: {
    off: (percent) => `${percent}% छूट`,
    isNew: 'नया आया है',
    from: ['', 'से शुरू'],
    code: 'कोड',
  },
  hinglish: {
    off: (percent) => `${percent}% OFF`,
    isNew: 'NEW IN',
    from: ['From', ''],
    code: 'Code',
  },
};

const NAME_STYLE: TextStyle = { weight: 600, lineHeight: 1.16, tracking: -0.02, balance: true };
const PRICE_STYLE: TextStyle = { weight: 700, lineHeight: 1, tracking: -0.02 };
const NAME_LINES = 3;
/** A photo that is drawn this much larger than it is looks soft. */
export const SOFT_SCALE = 1.6;

/** The largest size that shows the whole text; the smallest one cuts it. */
export function fit(
  text: string,
  style: TextStyle,
  sizes: readonly number[],
  width: number,
  maxLines: number
): TextBlock {
  const clean = cleanText(text);
  let block = EMPTY_BLOCK;
  for (const size of sizes) {
    block = layoutText(clean, style, Math.round(size), width, { maxLines });
    if (!block.cut && !block.broken) return block;
  }
  return block;
}

/**
 * The name with its variant, which decides what the price is true of. So a name that is too long
 * loses its own last words, never the variant.
 */
function fitName(
  { name, variant }: { name: string; variant: string | null },
  style: TextStyle,
  sizes: readonly number[],
  width: number
): TextBlock {
  const whole = fit(variant ? `${name}, ${variant}` : name, style, sizes, width, NAME_LINES);
  if (!whole.cut || !variant) return whole;
  const words = cleanText(name).text.split(' ');
  for (let count = words.length - 1; count > 0; count -= 1) {
    const start = words
      .slice(0, count)
      .join(' ')
      .replace(/[\s,;:|–-]+$/, '');
    const block = fit(`${start}…, ${variant}`, style, sizes.slice(-1), width, NAME_LINES);
    if (!block.cut) return { ...block, cut: true };
  }
  return { ...fit(variant, style, sizes, width, NAME_LINES), cut: true };
}

export const oneLine = (text: string, weight: FontWeight, size: number, tracking = 0) =>
  layoutText(cleanText(text), { weight, lineHeight: 1, tracking }, Math.round(size), 10_000);

/** Baseline of the first line, from the top of the block. */
export const baseline = (block: TextBlock) => block.lines[0]?.y ?? 0;

/** Something of a known size that is drawn once its place is known. */
export interface Part {
  width: number;
  height: number;
  draw: (x: number, y: number) => string;
}

export const nothing: Part = { width: 0, height: 0, draw: () => '' };

export function textPart(
  block: TextBlock,
  colour: string,
  align: 'left' | 'center' = 'left',
  width?: number
): Part {
  return {
    width: width ?? block.width,
    height: block.height,
    draw: (x, y) => drawText(block, x, y, colour, { align, width }),
  };
}

export interface Colours {
  ink: string;
  body: string;
  /** Price and percent; readable at a large size. */
  accent: string;
  pill: { fill: string; ink: string };
}

/** 0 for a grey, 255 for a pure colour. */
function vividness(hex: string): number {
  const channels = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return Math.max(...channels) - Math.min(...channels);
}

export function coloursOf(
  theme: SlideTheme,
  { look, brand }: Pick<ProductPictureInput, 'look' | 'brand'>
): Colours {
  const plain: Colours = {
    ink: theme.ink,
    body: theme.body,
    accent: theme.mark.kind === 'colour' ? theme.mark.colour : theme.ink,
    pill: theme.strong,
  };
  if (look !== 'dark') return plain;
  // On black the brand colour that glows is the right one; a deep one made lighter looks dusty.
  const [bright] = [brand.accent, brand.primary]
    .filter((colour) => contrast(colour, theme.bg) >= TEXT_CONTRAST && vividness(colour) >= 60)
    .sort((a, b) => vividness(b) - vividness(a));
  return bright
    ? { ...plain, accent: bright, pill: { fill: bright, ink: readableOn(bright) } }
    : plain;
}

/** What a see-through product stands on: seen on the background, and never too close to white. */
export function standOf(theme: SlideTheme, brand: BrandVisuals): string {
  if (luminance(theme.bg) < 0.7) return '#F2F1EE';
  const [tint] = [brand.primary, brand.accent].sort((a, b) => vividness(b) - vividness(a));
  return mix(theme.bg, tint, 0.13);
}

/** Text on a white card, whatever the look of the picture is. */
export function coloursOnCard(theme: SlideTheme): Colours {
  const { fill } = theme.tick;
  return {
    ink: theme.card.ink,
    body: theme.card.body,
    accent: contrast(fill, WHITE) >= TITLE_CONTRAST ? fill : theme.card.ink,
    pill: theme.tick,
  };
}

/** "From ₹799", or "₹799" with the old price struck through. */
function pricePart(
  card: ProductCard,
  colours: Colours,
  size: number,
  language: CaptionLanguage,
  maxWidth: number
): Part {
  if (!card.price) return nothing;
  const [before, after] = card.from ? WORDS[language].from : ['', ''];
  const build = (at: number) => {
    const small = at * 0.46;
    const items = [
      before && { block: oneLine(before, 500, small), colour: colours.body, struck: false },
      {
        block: layoutText(cleanText(card.price), PRICE_STYLE, Math.round(at), 10_000),
        colour: colours.accent,
        struck: false,
      },
      after && { block: oneLine(after, 500, small), colour: colours.body, struck: false },
      card.oldPrice && {
        block: oneLine(card.oldPrice, 500, at * 0.52),
        colour: colours.body,
        struck: true,
      },
    ].filter((item) => item !== '' && item !== null);
    const gap = at * 0.24;
    const width = items.reduce((sum, { block }) => sum + block.width + gap, -gap);
    return { items, gap, width };
  };
  let at = size;
  let built = build(at);
  while (built.width > maxWidth && at > size * 0.4) {
    at *= 0.92;
    built = build(at);
  }
  const base = Math.max(...built.items.map(({ block }) => baseline(block)));
  const below = Math.max(...built.items.map(({ block }) => block.height - baseline(block)));
  return {
    width: built.width,
    height: base + below,
    draw: (x, y) => {
      let left = x;
      return built.items
        .map(({ block, colour, struck }) => {
          const svg = drawText(block, left, y + base - baseline(block), colour);
          const line = struck
            ? `<rect x="${(left - 4).toFixed(1)}" y="${(y + base - block.size * 0.38).toFixed(1)}" width="${(block.width + 8).toFixed(1)}" height="${(block.size * 0.07).toFixed(1)}" fill="${colour}"/>`
            : '';
          left += block.width + built.gap;
          return svg + line;
        })
        .join('');
    },
  };
}

function pillPart(
  text: string,
  pill: { fill: string; ink: string },
  size: number,
  { dashed = false, maxWidth = 10_000 }: { dashed?: boolean; maxWidth?: number } = {}
): Part {
  const padX = size * 0.85;
  const style: TextStyle = { weight: 600, lineHeight: 1, tracking: 0.02 };
  const block = fit(text, style, [size, size * 0.85], maxWidth - padX * 2, 1);
  if (block.lines.length === 0) return nothing;
  const height = size * 2;
  const width = block.width + padX * 2;
  const line = block.lines[0];
  return {
    width,
    height,
    draw: (x, y) => {
      const radius = dashed ? size * 0.36 : height / 2;
      const box = `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${width.toFixed(1)}" height="${height.toFixed(1)}" rx="${radius.toFixed(1)}" fill="${pill.fill}"/>`;
      const inset = 7;
      const stitch = dashed
        ? `<rect x="${(x + inset).toFixed(1)}" y="${(y + inset).toFixed(1)}" width="${(width - inset * 2).toFixed(1)}" height="${(height - inset * 2).toFixed(1)}" rx="${(radius - 4).toFixed(1)}" fill="none" stroke="${pill.ink}" stroke-opacity="0.55" stroke-width="2.5" stroke-dasharray="9 8"/>`
        : '';
      // Middle of the ink, so that Hindi letters with signs above sit right as well.
      const ink = (line.up + line.down) * block.size;
      const top = y + (height - ink) / 2 - (line.y - line.up * block.size);
      return box + stitch + drawText(block, x + padX, top, pill.ink);
    },
  };
}

function couponPart(input: ProductPictureInput, colours: Colours, scale: number): Part {
  if (!input.coupon) return nothing;
  const text = `${WORDS[input.language ?? 'english'].code} ${input.coupon}`;
  return pillPart(text, colours.pill, 32 * scale, { dashed: true });
}

/** Room for a brand name, and somebody to tell when it still does not fit. */
interface NameRoom {
  width?: number;
  lines?: number;
  align?: 'left' | 'center';
  onCut?: () => void;
}

/** The client's logo, or the brand name when there is none that can be drawn. */
export async function brandPart(
  brand: BrandVisuals,
  background: string,
  ink: string,
  scale: number,
  { width = 420, lines = 1, align = 'left', onCut }: NameRoom = {}
): Promise<Part> {
  const logo = await slideLogo(brand.logoDataUri, background);
  if (logo) return logoPart(logo, scale);
  const block = fit(
    brand.brandName,
    { weight: 600, lineHeight: lines > 1 ? 1.15 : 1, balance: lines > 1 },
    [32 * scale, 26 * scale],
    width,
    lines
  );
  // A word that is wider than the line is split, which is no better.
  if (block.cut || block.broken) onCut?.();
  return textPart(block, ink, align, align === 'center' ? block.width : undefined);
}

function logoPart(logo: SlideLogo, scale: number): Part {
  const [padX, padY] = logo.plate ? [18, 12] : [0, 0];
  const width = logo.width * scale;
  const height = logo.height * scale;
  return {
    width: width + padX * 2,
    height: height + padY * 2,
    draw: (x, y) => {
      const at = `x="${(x + padX).toFixed(1)}" y="${(y + padY).toFixed(1)}" width="${width.toFixed(1)}" height="${height.toFixed(1)}"`;
      const plate = logo.plate
        ? `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(width + padX * 2).toFixed(1)}" height="${(height + padY * 2).toFixed(1)}" rx="16" fill="${logo.plate}"/>`
        : '';
      const round = logo.solid && !logo.plate;
      return (
        plate +
        (round ? `<clipPath id="logo"><rect ${at} rx="12"/></clipPath>` : '') +
        `<image href="${logo.dataUri}" ${at}${round ? ' clip-path="url(#logo)"' : ''}/>`
      );
    },
  };
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Shape = { kind: 'rect'; radius: number } | { kind: 'arch'; radius: number };

function outline({ x, y, width, height }: Box, shape: Shape): string {
  if (shape.kind === 'rect') {
    return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${shape.radius}"`;
  }
  const top = Math.min(width / 2, height * 0.6);
  const r = shape.radius;
  return (
    `<path d="M${x} ${y + top}A${width / 2} ${top} 0 0 1 ${x + width} ${y + top}V${y + height - r}` +
    `A${r} ${r} 0 0 1 ${x + width - r} ${y + height}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + height - r}Z"`
  );
}

interface DrawnPhoto {
  svg: string;
  /** How much larger the photo is drawn than it is. */
  scale: number;
}

/** The photo in its place: a real photo fills it, a product on a plain background stands in it. */
export async function photoSvg(
  photo: ProductPhoto,
  place: Box,
  shape: Shape,
  shadow: number,
  stand = WHITE
): Promise<DrawnPhoto> {
  const box: Box = {
    x: Math.round(place.x),
    y: Math.round(place.y),
    width: Math.round(place.width),
    height: Math.round(place.height),
  };
  const form = outline(box, shape);
  const under = shadow
    ? `<g filter="url(#soft)" opacity="${shadow}">${outline({ ...box, y: box.y + 18 }, shape)} fill="#000000"/></g>`
    : '';
  const clip = `<clipPath id="photo">${form}/></clipPath>`;
  if (photo.mode === 'cover') {
    const data = await sharp(photo.data)
      .resize(box.width, box.height, { fit: 'cover', position: sharp.strategy.attention })
      .jpeg({ quality: 94, chromaSubsampling: '4:4:4' })
      .toBuffer();
    return {
      svg: `${under}${clip}<image href="data:image/jpeg;base64,${data.toString('base64')}" x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" clip-path="url(#photo)"/>`,
      scale: Math.max(box.width / photo.width, box.height / photo.height),
    };
  }
  // An arch is narrow at the top, so the product stands lower and gets less height.
  const arch = shape.kind === 'arch';
  const pad = Math.min(box.width, box.height) * 0.075;
  const head = arch ? box.height * 0.13 : pad;
  const room = {
    width: Math.round(box.width - pad * (arch ? 2.6 : 2)),
    height: Math.round(box.height - head - pad),
  };
  const { data, info } = await sharp(photo.data)
    .resize(room.width, room.height, { fit: 'inside' })
    .png({ compressionLevel: 6 })
    .toBuffer({ resolveWithObject: true });
  const x = Math.round(box.x + (box.width - info.width) / 2);
  const y = Math.round(box.y + head + (room.height - info.height) / 2);
  return {
    svg:
      `${under}${form} fill="${photo.backdrop ?? stand}"/>` +
      `<image href="data:image/png;base64,${data.toString('base64')}" x="${x}" y="${y}" width="${info.width}" height="${info.height}"/>`,
    scale: info.width / photo.width,
  };
}

interface Scene {
  input: ProductPictureInput;
  frame: Frame;
  theme: SlideTheme;
  language: CaptionLanguage;
  /** Filled by the layout: the name did not fit. */
  name: (style: Partial<TextStyle>, sizes: readonly number[], width: number) => TextBlock;
  /** Draws the photo and remembers whether it became soft. */
  drawPhoto: (place: Box, shape: Shape, shadow: number, stand?: string) => Promise<string>;
}

type Compose = (scene: Scene, photo: ProductPhoto) => Promise<string>;

export const inner = (frame: Frame) => frame.right - frame.left;
const NAME_SIZES = [66, 60, 54, 48, 43, 39];

/** Price left and logo right on one line, or the logo under it when they would touch. */
function footer(price: Part, brand: Part, width: number): Part {
  if (brand.width === 0) return price;
  if (price.width === 0) return brand;
  if (price.width + brand.width + 48 <= width) {
    const height = Math.max(price.height, brand.height);
    return {
      width,
      height,
      draw: (x, y) =>
        price.draw(x, y + (height - price.height) / 2) +
        brand.draw(x + width - brand.width, y + (height - brand.height) / 2),
    };
  }
  return {
    width,
    height: price.height + 30 + brand.height,
    draw: (x, y) => price.draw(x, y) + brand.draw(x, y + price.height + 30),
  };
}

/** Parts under each other; empty ones take no room. */
export function stack(
  parts: { part: Part; gap: number }[],
  align: 'left' | 'center',
  width: number
): Part {
  const shown = parts.filter(({ part }) => part.height > 0);
  const height = shown.reduce(
    (sum, { part, gap }, index) => sum + part.height + (index ? gap : 0),
    0
  );
  return {
    width,
    height,
    draw: (x, y) => {
      let top = y;
      return shown
        .map(({ part, gap }, index) => {
          if (index) top += gap;
          const svg = part.draw(align === 'center' ? x + (width - part.width) / 2 : x, top);
          top += part.height;
          return svg;
        })
        .join('');
    },
  };
}

/** Photo above, name and price below on the background of the look. */
const priceCard: Compose = async ({ input, frame, theme, language, name, drawPhoto }, photo) => {
  const colours = coloursOf(theme, input);
  const width = inner(frame);
  const s = frame.scale;
  const text = stack(
    [
      { part: textPart(name({}, NAME_SIZES, width), colours.ink), gap: 0 },
      { part: couponPart(input, colours, s), gap: 28 * s },
      {
        part: footer(
          pricePart(input.card, colours, 92 * s, language, width),
          await brandPart(input.brand, theme.bg, colours.ink, 1),
          width
        ),
        gap: 32 * s,
      },
    ],
    'left',
    width
  );
  const textTop = frame.bottom - text.height;
  const cover = photo.mode === 'cover';
  const place: Box = cover
    ? { x: 0, y: 0, width: frame.width, height: textTop - 58 * s }
    : { x: frame.left, y: frame.top, width, height: textTop - 54 * s - frame.top };
  return (
    (await drawPhoto(
      place,
      { kind: 'rect', radius: cover ? 0 : 44 },
      cover ? 0 : theme.shadow,
      standOf(theme, input.brand)
    )) + text.draw(frame.left, textTop)
  );
};

/** The percent is the headline; the product stands right under it. */
const offer: Compose = async ({ input, frame, theme, language, name, drawPhoto }) => {
  const colours = coloursOf(theme, input);
  const width = inner(frame);
  const s = frame.scale;
  const percent = fit(
    WORDS[language].off(input.card.percent ?? 0),
    { weight: 700, lineHeight: 1, tracking: language === 'hindi' ? 0 : -0.045 },
    [212, 200, 188, 176, 160, 140, 120].map((size) => size * s),
    width,
    1
  );
  const text = stack(
    [
      {
        part: textPart(
          name(
            {},
            NAME_SIZES.map((size) => size * 0.82),
            width
          ),
          colours.ink
        ),
        gap: 0,
      },
      {
        part: footer(
          pricePart(input.card, { ...colours, accent: colours.ink }, 84 * s, language, width),
          input.coupon ? couponPart(input, colours, s) : nothing,
          width
        ),
        gap: 28 * s,
      },
    ],
    'left',
    width
  );
  const brand = await brandPart(input.brand, theme.bg, colours.ink, 0.9);
  const textTop = frame.bottom - text.height;
  const percentTop = frame.top + brand.height + 40 * s;
  // From the ink, not the line: a Hindi letter can have a sign far below.
  const percentBottom =
    percentTop + baseline(percent) + (percent.lines[0]?.down ?? 0) * percent.size;
  const photoTop = percentBottom + 46 * s;
  const place: Box = { x: frame.left, y: photoTop, width, height: textTop - 48 * s - photoTop };
  const glow = `<circle cx="${frame.width * 0.9}" cy="${percentTop}" r="${frame.width * 0.46}" fill="${theme.shape}"/>`;
  return (
    glow +
    brand.draw(frame.left, frame.top) +
    drawText(percent, frame.left - 6 * s, percentTop, colours.accent) +
    (await drawPhoto(
      place,
      { kind: 'rect', radius: 44 },
      theme.shadow,
      standOf(theme, input.brand)
    )) +
    text.draw(frame.left, textTop)
  );
};

/** A real photo fills the picture; a product on a plain background stands in an arch. */
const newArrival: Compose = async ({ input, frame, theme, language, name, drawPhoto }, photo) => {
  const s = frame.scale;
  const label = WORDS[language].isNew;
  if (photo.mode === 'cover') {
    const light = input.look === 'light';
    const colours = light ? coloursOnCard(theme) : coloursOf(theme, input);
    const pad = light ? 48 * s : 0;
    // The white card may come a little closer to the edge than bare text.
    const left = light ? frame.left - 26 : frame.left;
    const cardWidth = light ? inner(frame) + 52 : inner(frame);
    const width = cardWidth - pad * 2;
    const text = stack(
      [
        { part: pillPart(label, colours.pill, 28 * s), gap: 0 },
        { part: textPart(name({}, NAME_SIZES, width), colours.ink), gap: 28 * s },
        { part: couponPart(input, colours, s), gap: 26 * s },
        {
          part: footer(
            pricePart(input.card, colours, 76 * s, language, width),
            light ? await brandPart(input.brand, WHITE, colours.ink, 0.9) : nothing,
            width
          ),
          gap: 26 * s,
        },
      ],
      'left',
      width
    );
    const bottom = light ? frame.bottom + (input.format === 'story' ? 0 : 30) : frame.bottom;
    const textTop = bottom - pad - text.height;
    // The photo ends behind the text, so the product stays above the words. Without a card it also
    // fades into the background there, which keeps them readable on any photo.
    const full: Box = {
      x: 0,
      y: 0,
      width: frame.width,
      height: Math.min(frame.height, Math.round(textTop + (light ? 24 : 70) * s)),
    };
    const fadeTop = textTop - 260 * s;
    const fade =
      `<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">` +
      [
        [0, 0],
        [0.2, 0.1],
        [0.4, 0.34],
        [0.6, 0.66],
        [0.78, 0.92],
        [1, 1],
      ]
        .map(
          ([at, opacity]) =>
            `<stop offset="${at}" stop-color="${theme.bg}" stop-opacity="${opacity}"/>`
        )
        .join('') +
      `</linearGradient><rect x="0" y="${fadeTop.toFixed(1)}" width="${frame.width}" height="${(full.height - fadeTop + 1).toFixed(1)}" fill="url(#fade)"/>`;
    const card = `<rect x="${left}" y="${(textTop - pad).toFixed(1)}" width="${cardWidth}" height="${(text.height + pad * 2).toFixed(1)}" rx="40" fill="${WHITE}"/>`;
    // On a photo of unknown colours the logo always gets a plate.
    const logo = light ? null : await slideLogo(input.brand.logoDataUri, WHITE);
    const plated = logo
      ? logoPart({ ...logo, plate: logo.plate ?? (logo.solid ? null : WHITE) }, 0.9)
      : null;
    const nameTag =
      light || plated
        ? nothing
        : pillPart(input.brand.brandName, { fill: WHITE, ink: NEAR_BLACK }, 26 * s, {
            maxWidth: inner(frame),
          });
    return (
      (await drawPhoto(full, { kind: 'rect', radius: 0 }, 0)) +
      (light ? card : fade) +
      (plated ?? nameTag).draw(frame.left, frame.top) +
      text.draw(left + pad, textTop)
    );
  }

  const colours = coloursOf(theme, input);
  const width = inner(frame);
  const text = stack(
    [
      {
        part: textPart(
          name(
            {},
            NAME_SIZES.map((size) => size * 0.92),
            width
          ),
          colours.ink,
          'center',
          width
        ),
        gap: 0,
      },
      { part: pricePart(input.card, colours, 70 * s, language, width), gap: 26 * s },
      { part: couponPart(input, colours, s), gap: 28 * s },
    ],
    'center',
    width
  );
  const brand = await brandPart(input.brand, theme.bg, colours.ink, 0.95);
  const pill = pillPart(label, colours.pill, 30 * s);
  const textTop = frame.bottom - text.height;
  const middle = frame.width / 2;
  const top = frame.top + brand.height + 40 * s;
  const height = textTop - top - pill.height / 2 - 40 * s;
  const archWidth = Math.min(width * 0.86, height * 0.98);
  const place: Box = { x: middle - archWidth / 2, y: top, width: archWidth, height };
  return (
    brand.draw(middle - brand.width / 2, frame.top) +
    (await drawPhoto(
      place,
      { kind: 'arch', radius: 36 },
      theme.shadow,
      standOf(theme, input.brand)
    )) +
    pill.draw(middle - pill.width / 2, top + height - pill.height / 2) +
    text.draw(frame.left, textTop)
  );
};

/** Mostly photo and air: small logo, quiet name, price at the end of the line. */
const clean: Compose = async ({ input, frame, theme, language, name, drawPhoto }) => {
  const colours = coloursOf(theme, input);
  const width = inner(frame);
  const s = frame.scale;
  const price = pricePart(input.card, { ...colours, accent: colours.ink }, 54 * s, language, width);
  const gap = 56 * s;
  const beside = price.width > 0 && price.width <= width * 0.42;
  const nameWidth = beside ? width - price.width - gap : width;
  const title = textPart(
    name(
      { weight: 500, lineHeight: 1.22, tracking: -0.01, balance: false },
      [44, 40, 36, 33].map((size) => size * s),
      nameWidth
    ),
    colours.ink
  );
  const row: Part = beside
    ? {
        width,
        height: Math.max(title.height, price.height),
        draw: (x, y) => title.draw(x, y) + price.draw(x + width - price.width, y),
      }
    : stack(
        [
          { part: title, gap: 0 },
          { part: price, gap: 20 * s },
        ],
        'left',
        width
      );
  const text = stack(
    [
      { part: row, gap: 0 },
      { part: couponPart(input, colours, s * 0.86), gap: 28 * s },
    ],
    'left',
    width
  );
  const brand = await brandPart(input.brand, theme.bg, colours.ink, 0.9);
  const textTop = frame.bottom - text.height;
  const top = frame.top + brand.height + 44 * s;
  const place: Box = { x: frame.left, y: top, width, height: textTop - 44 * s - top };
  return (
    brand.draw(frame.width / 2 - brand.width / 2, frame.top) +
    (await drawPhoto(place, { kind: 'rect', radius: 10 }, 0, standOf(theme, input.brand))) +
    text.draw(frame.left, textTop)
  );
};

const LAYOUTS: Record<ProductLayout, Compose> = {
  'price-card': priceCard,
  offer,
  'new-arrival': newArrival,
  clean,
};

/** A product without a photo: its name is the picture. */
async function withoutPhoto({ input, frame, theme, language, name }: Scene): Promise<string> {
  const colours = coloursOf(theme, input);
  const width = inner(frame);
  const s = frame.scale;
  const { layout, card } = input;
  const label =
    layout === 'offer'
      ? WORDS[language].off(card.percent ?? 0)
      : layout === 'new-arrival'
        ? WORDS[language].isNew
        : null;
  const text = stack(
    [
      { part: label ? pillPart(label, colours.pill, 40 * s) : nothing, gap: 0 },
      {
        part: textPart(name({ weight: 700 }, [118, 104, 92, 80, 70, 60, 52], width), colours.ink),
        gap: 44 * s,
      },
      { part: pricePart(card, colours, 100 * s, language, width), gap: 44 * s },
      { part: couponPart(input, colours, s), gap: 40 * s },
    ],
    'left',
    width
  );
  const brand = await brandPart(input.brand, theme.bg, colours.ink, 1);
  const top = frame.top + (frame.bottom - frame.top - text.height) / 2;
  return (
    `<circle cx="${frame.width}" cy="${frame.height * 0.16}" r="${frame.width * 0.5}" fill="${theme.shape}"/>` +
    brand.draw(frame.left, frame.top) +
    text.draw(frame.left, top)
  );
}

function warningsOf(
  input: ProductPictureInput,
  title: ReturnType<typeof pictureTitle>,
  { cut, soft }: { cut: boolean; soft: boolean }
): string[] {
  const { card, photo, brand } = input;
  const warnings: string[] = [];
  if (!photo) warnings.push('This product has no photo in Shopify, so the picture only has text.');
  else if (soft) warnings.push('The product photo is small and can look blurry.');
  if (cut) {
    warnings.push(
      'The product name is too long for the picture and is cut. Write a shorter one under “Name on the picture”.'
    );
  }
  if (card.variant && !title.variant) {
    warnings.push(
      `The price is only true of “${card.variant}”, which the picture font cannot write. Check that the name on the picture says so.`
    );
  }
  const missing = [
    ...new Set(
      [title.name, title.variant, brand.logoDataUri ? '' : brand.brandName].flatMap(
        (text) => cleanText(text).missing
      )
    ),
  ];
  if (missing.length > 0) {
    warnings.push(
      `The picture font cannot draw ${missing.slice(0, 8).join(' ')}${missing.length > 8 ? ' and more' : ''}, so ${missing.length === 1 ? 'it is' : 'they are'} left out.`
    );
  }
  return warnings;
}

/** The drawing on its background, as a JPEG in the exact size of the frame. */
export async function pictureJpeg(
  { width, height }: Pick<Frame, 'width' | 'height'>,
  background: string,
  body: string
): Promise<Buffer> {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<defs><filter id="soft" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur stdDeviation="24"/></filter></defs>` +
    `<rect width="${width}" height="${height}" fill="${background}"/>${body}</svg>`;
  // Sharp writes no metadata unless it is asked to.
  return sharp(Buffer.from(svg), { limitInputPixels: 40_000_000 })
    .flatten({ background })
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

/** Goes through `queuePicture`: it needs a lot of memory. */
export async function renderProductPicture(input: ProductPictureInput): Promise<ProductPicture> {
  const frame = PICTURE_FRAMES[input.format];
  const theme = slideTheme(input.look, input.brand);
  const title = pictureTitle(input.card, input.pictureName);
  const seen = { cut: false, soft: false };
  const scene: Scene = {
    input,
    frame,
    theme,
    language: input.language ?? 'english',
    name: (style, sizes, width) => {
      const block = fitName(
        title,
        { ...NAME_STYLE, ...style },
        sizes.map((size) => size * frame.scale),
        width
      );
      seen.cut ||= block.cut;
      return block;
    },
    drawPhoto: async (...place) => {
      const { svg, scale } = await photoSvg(input.photo!, ...place);
      seen.soft ||= scale > SOFT_SCALE;
      return svg;
    },
  };
  const body = input.photo
    ? await LAYOUTS[input.layout](scene, input.photo)
    : await withoutPhoto(scene);
  const data = await pictureJpeg(frame, theme.bg, body);
  return { data, warnings: warningsOf(input, title, seen) };
}
