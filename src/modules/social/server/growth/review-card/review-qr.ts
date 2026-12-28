import 'server-only';
import sharp from 'sharp';
import { encode } from 'uqr';
import type { CaptionLanguage } from '../../../config/product-post';
import { NEAR_BLACK, slideTheme, WHITE } from '../../ai-team/slides/theme';
import type { BrandVisuals } from '../../media/template-renderer';
import { brandPart, fit, stack, textPart, type Part } from '../product-post/product-picture';

/** Empty squares around the code; scanners need four. */
const QUIET_ZONE = 4;

/** The squares of the code, `true` for black, with its empty edge. */
export function qrSquares(url: string): boolean[][] {
  // Level M survives a scratch or a fold. Never raised by itself, which would make the squares smaller.
  return encode(url, { ecc: 'M', border: QUIET_ZONE, boostEcc: false }).data;
}

/** One path for all black squares, each `size` large, with the code's top left corner at x, y. */
function squaresPath(squares: boolean[][], x: number, y: number, size: number): string {
  let path = '';
  squares.forEach((row, top) => {
    for (let left = 0; left < row.length; left += 1) {
      if (!row[left]) continue;
      let end = left;
      while (row[end]) end += 1;
      path += `M${x + left * size} ${y + top * size}h${(end - left) * size}v${size}h${(left - end) * size}z`;
      left = end;
    }
  });
  return path;
}

export function qrSvg(url: string): string {
  const squares = qrSquares(url);
  const side = squares.length;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${side * 10}" height="${side * 10}" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges">` +
    `<rect width="${side}" height="${side}" fill="#FFFFFF"/><path d="${squaresPath(squares, 0, 0, 1)}" fill="#000000"/></svg>`
  );
}

/** Whole pixels per square, so every edge is sharp; what is left over makes the white edge wider. */
export function qrPng(url: string, size: number): Promise<Buffer> {
  const squares = qrSquares(url);
  const square = Math.floor(size / squares.length);
  const edge = Math.floor((size - square * squares.length) / 2);
  const pixels = Buffer.alloc(size * size, 255);
  squares.forEach((row, top) =>
    row.forEach((isBlack, left) => {
      if (!isBlack) return;
      for (let line = 0; line < square; line += 1) {
        const from = (edge + top * square + line) * size + edge + left * square;
        pixels.fill(0, from, from + square);
      }
    })
  );
  return sharp(pixels, { raw: { width: size, height: size, channels: 1 } })
    .png()
    .toBuffer();
}

/** A6 at 300 dots per inch. */
export const QR_CARD = { width: 1240, height: 1748, dpi: 300 };

const WORDS: Record<CaptionLanguage, { title: string; line: string }> = {
  english: {
    title: 'Review us on Google',
    line: 'Scan the code with your phone camera and tell us how it was.',
  },
  hindi: {
    title: 'Google पर हमें रिव्यू दीजिए',
    line: 'फ़ोन के कैमरे से कोड स्कैन कीजिए और अपना अनुभव बताइए।',
  },
  hinglish: {
    title: 'Google par humein review dijiye',
    line: 'Phone ke camera se code scan kijiye aur apna experience bataiye.',
  },
};

/** The empty edge of the card. */
const edge = 110;

/** The logo, or the name of the shop over the whole width of the card, on two lines at most. */
function brandOnCard(brand: BrandVisuals, onCut?: () => void): Promise<Part> {
  const theme = slideTheme('brand', brand);
  return brandPart(brand, theme.bg, theme.ink, 1.75, {
    width: QR_CARD.width - edge * 2,
    lines: 2,
    align: 'center',
    onCut,
  });
}

/** What a person should know before the card is printed. */
export async function qrCardWarnings(brand: BrandVisuals): Promise<string[]> {
  const warnings: string[] = [];
  await brandOnCard(brand, () =>
    warnings.push(
      'The name of the shop is too long for the card and is cut. Add a logo or a shorter name in the brand kit.'
    )
  );
  return warnings;
}

/** The code on a card in the client's colours, to print and put on the counter or into a parcel. */
export async function qrCardPng(
  url: string,
  { brand, language }: { brand: BrandVisuals; language: CaptionLanguage }
): Promise<Buffer> {
  const { width, height, dpi } = QR_CARD;
  const theme = slideTheme('brand', brand);
  const room = width - edge * 2;
  const words = WORDS[language];
  const logo = await brandOnCard(brand);
  const title = fit(
    words.title,
    { weight: 700, lineHeight: 1.12, tracking: -0.025, balance: true },
    [116, 108, 100, 92],
    room,
    2
  );
  const line = fit(
    words.line,
    { weight: 500, lineHeight: 1.35, balance: true },
    [46, 43, 40],
    room - 60,
    3
  );
  const squares = qrSquares(url);
  const text = stack(
    [
      { part: logo, gap: 0 },
      { part: textPart(title, theme.ink, 'center', room), gap: 56 },
    ],
    'center',
    room
  );
  const under = textPart(line, theme.body, 'center', room);
  const spare = height - edge * 2 - text.height - under.height - 56 * 2;
  // Whole pixels per square here too.
  const square = Math.floor(Math.min(spare, 860) / squares.length);
  const side = square * squares.length;
  const free = Math.max(0, spare - side);
  const top = edge + free * 0.42;
  const codeTop = Math.round(top + text.height + 56);
  const codeLeft = Math.round((width - side) / 2);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<rect width="${width}" height="${height}" fill="${theme.bg}"/>` +
    `<circle cx="${width}" cy="0" r="${width * 0.5}" fill="${theme.shape}"/>` +
    `<circle cx="0" cy="${height}" r="${width * 0.42}" fill="${theme.shape}"/>` +
    text.draw(edge, top) +
    // The code's own empty edge stays white and square inside the round corners.
    `<rect x="${codeLeft - 16}" y="${codeTop - 16}" width="${side + 32}" height="${side + 32}" rx="44" fill="${WHITE}"/>` +
    `<path d="${squaresPath(squares, codeLeft, codeTop, square)}" fill="${NEAR_BLACK}" shape-rendering="crispEdges"/>` +
    under.draw(edge, codeTop + side + 60) +
    `</svg>`;
  return sharp(Buffer.from(svg))
    .flatten({ background: theme.bg })
    .withDensity(dpi)
    .png()
    .toBuffer();
}
