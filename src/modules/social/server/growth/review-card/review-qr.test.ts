import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { QR_PNG_SIZES } from '../../../config/review-card';
import { parseReviewLink } from '../../../lib/review-link';
import { QR_CARD, qrCardPng, qrCardWarnings, qrPng, qrSquares, qrSvg } from './review-qr';

const parsed = parseReviewLink('ChIJTESTxxTESTxxTESTxxTEST') as { url: string };
const LINKS = [
  parsed.url,
  'https://g.page/r/CTestTest/review',
  `https://g.page/r/${'aZ9-'.repeat(35)}`,
];
const brand = {
  brandName: 'Test Brand',
  logoDataUri: null,
  primary: '#17423B',
  accent: '#F2B84B',
  text: '#FFFFFF',
  mutedText: '#DDDDDD',
};

/*
 * A small reader of QR codes after ISO 18004, written apart from the package that makes them. Level M
 * up to version 10: error correction bytes per block, then blocks and their data bytes.
 */
const BLOCKS: [number, ...[number, number][]][] = [
  [10, [1, 16]],
  [16, [1, 28]],
  [26, [1, 44]],
  [18, [2, 32]],
  [24, [2, 43]],
  [16, [4, 27]],
  [18, [4, 31]],
  [22, [2, 38], [2, 39]],
  [22, [3, 36], [2, 37]],
  [26, [4, 43], [1, 44]],
];
const ALIGN = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];
const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];
const times = (a: number, b: number) => {
  let product = 0;
  for (let x = a, y = b; y; y >>= 1, x = (x << 1) ^ (x & 0x80 ? 0x11d : 0)) if (y & 1) product ^= x;
  return product;
};

/** `code` is without its white edge. */
function read(code: boolean[][]): { text: string; level: number } {
  const size = code.length;
  const version = (size - 17) / 4;
  let format = 0;
  const around = [
    ...[0, 1, 2, 3, 4, 5, 7].map((c) => code[8][c]),
    code[8][8],
    ...[7, 5, 4, 3, 2, 1, 0].map((r) => code[r][8]),
  ];
  for (const bit of around) format = (format << 1) | Number(bit);
  format ^= 0x5412;
  const isMasked = MASKS[(format >> 10) & 7];

  const align = ALIGN[version - 1];
  const isFixed = (r: number, c: number) =>
    (r < 9 && c < 9) ||
    (r < 9 && c >= size - 8) ||
    (r >= size - 8 && c < 9) ||
    r === 6 ||
    c === 6 ||
    (version >= 7 && ((r < 6 && c >= size - 11) || (c < 6 && r >= size - 11))) ||
    align.some((y) =>
      align.some((x) => {
        const inCorner =
          (y === 6 && x === 6) || (y === 6 && x === size - 7) || (y === size - 7 && x === 6);
        return !inCorner && Math.abs(r - y) <= 2 && Math.abs(c - x) <= 2;
      })
    );
  const bits: number[] = [];
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right -= 1;
    for (let step = 0; step < size; step += 1) {
      const r = up ? size - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (!isFixed(r, c)) bits.push(Number(code[r][c] !== isMasked(r, c)));
      }
    }
    up = !up;
  }
  const bytes = Array.from({ length: Math.floor(bits.length / 8) }, (_, index) =>
    parseInt(bits.slice(index * 8, index * 8 + 8).join(''), 2)
  );
  const [parity, ...groups] = BLOCKS[version - 1];
  const lengths = groups.flatMap(([count, length]) => Array<number>(count).fill(length));
  const blocks: number[][] = lengths.map(() => []);
  let at = 0;
  for (let index = 0; index < Math.max(...lengths); index += 1) {
    lengths.forEach((length, block) => {
      if (index < length) blocks[block].push(bytes[at++]);
    });
  }
  const data = blocks.flatMap((block) => [...block]);
  for (let index = 0; index < parity; index += 1) {
    blocks.forEach((block) => block.push(bytes[at++]));
  }
  // No error anywhere: every block is zero at the first powers of two.
  for (const block of blocks) {
    let power = 1;
    for (let index = 0; index < parity; index += 1) {
      expect(block.reduce((sum, byte) => times(sum, power) ^ byte, 0)).toBe(0);
      power = times(power, 2);
    }
  }
  const stream = data.map((byte) => byte.toString(2).padStart(8, '0')).join('');
  expect(stream.slice(0, 4)).toBe('0100');
  const countBits = version < 10 ? 8 : 16;
  const length = parseInt(stream.slice(4, 4 + countBits), 2);
  const text = Array.from({ length }, (_, index) =>
    String.fromCharCode(
      parseInt(stream.slice(4 + countBits + index * 8, 12 + countBits + index * 8), 2)
    )
  ).join('');
  return { text, level: format >> 13 };
}

/** The squares in a picture of a code on white, found from its first corner. */
async function squaresIn(picture: Buffer) {
  const { data, info } = await sharp(picture)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const dark = (x: number, y: number) => data[(y * info.width + x) * info.channels] < 128;
  const first = Array.from({ length: info.width * info.height }, (_, index) => index).find(
    (index) => dark(index % info.width, Math.floor(index / info.width))
  )!;
  const [left, top] = [first % info.width, Math.floor(first / info.width)];
  let corner = 0;
  while (dark(left + corner, top)) corner += 1;
  const square = corner / 7;
  let right = info.width - 1;
  while (!dark(right, top)) right -= 1;
  const side = (right + 1 - left) / square;
  expect([Number.isInteger(square), Number.isInteger(side)]).toEqual([true, true]);
  const half = Math.floor(square / 2);
  return {
    square,
    edge: Math.min(left, top, info.width - 1 - right),
    code: Array.from({ length: side }, (_, y) =>
      Array.from({ length: side }, (_, x) =>
        dark(left + x * square + half, top + y * square + half)
      )
    ),
  };
}

describe('QR code', () => {
  it('holds the link at level M, with four empty squares around it', () => {
    for (const link of LINKS) {
      const squares = qrSquares(link);
      const code = squares.slice(4, -4).map((row) => row.slice(4, -4));
      // 00 is level M.
      expect(read(code)).toEqual({ text: link, level: 0 });
      expect(squares.slice(0, 4).flat().some(Boolean)).toBe(false);
      expect(squares.some((row) => row.slice(0, 4).some(Boolean))).toBe(false);
    }
  });

  it('can be read from the PNG files, whose squares are whole pixels', async () => {
    for (const size of QR_PNG_SIZES) {
      const picture = await qrPng(LINKS[0], size);
      expect(await sharp(picture).metadata()).toMatchObject({
        format: 'png',
        width: size,
        height: size,
      });
      const { code, square, edge } = await squaresIn(picture);
      expect(read(code).text).toBe(LINKS[0]);
      expect(edge).toBeGreaterThanOrEqual(square * 4);
    }
  });

  it('can be read from the SVG', async () => {
    const picture = await sharp(Buffer.from(qrSvg(LINKS[1])))
      .png()
      .toBuffer();
    expect(read((await squaresIn(picture)).code).text).toBe(LINKS[1]);
    expect(qrSvg(LINKS[1])).not.toMatch(/script|href/);
  });

  it('can be read from the A6 card, in every language and for dark and bright brands', async () => {
    for (const [language, primary] of [
      ['english', '#17423B'],
      ['hindi', '#FFD23F'],
      ['hinglish', '#0B0B12'],
    ] as const) {
      const card = await qrCardPng(LINKS[0], { language, brand: { ...brand, primary } });
      const meta = await sharp(card).metadata();
      expect([meta.width, meta.height, meta.density]).toEqual([QR_CARD.width, QR_CARD.height, 300]);
      const { data, info } = await sharp(card)
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      // The lowest wide white strip is the end of the plate that the code stands on.
      const isWhite = (x: number, y: number) => data[(y * info.width + x) * info.channels] === 255;
      const middle = info.width / 2;
      const strip = Array.from({ length: 500 }, (_, index) => middle - 250 + index);
      let bottom = info.height - 1;
      while (!strip.every((x) => isWhite(x, bottom))) bottom -= 1;
      let left = middle;
      while (isWhite(left - 1, bottom - 20)) left -= 1;
      const side = (middle - left) * 2;
      const plate = await sharp(card)
        .extract({ left: left + 20, top: bottom - side + 20, width: side - 40, height: side - 40 })
        .png()
        .toBuffer();
      expect(read((await squaresIn(plate)).code).text).toBe(LINKS[0]);
    }
  });

  it('shows the whole name of a shop without a logo, and says when it cannot', async () => {
    const named = (brandName: string) => ({ ...brand, logoDataUri: null, brandName });
    for (const name of [
      'Test Brand',
      'Shree Ganesh Handicrafts and Marble Emporium, Jaipur',
      'श्री गणेश हस्तशिल्प और मार्बल एम्पोरियम, जयपुर',
    ]) {
      expect(await qrCardWarnings(named(name))).toEqual([]);
    }
    for (const name of [
      'A long name of a shop '.repeat(6),
      'Handicraftsandmarbleemporium'.repeat(3),
    ]) {
      expect((await qrCardWarnings(named(name))).join()).toMatch(/too long for the card/);
    }
    const card = await qrCardPng(LINKS[0], {
      language: 'english',
      brand: named('Shree Ganesh Handicrafts and Marble Emporium, Jaipur'),
    });
    expect(await sharp(card).metadata()).toMatchObject({ width: QR_CARD.width });
  });
});
