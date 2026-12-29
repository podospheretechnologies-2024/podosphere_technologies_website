import 'server-only';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { contrast, NEAR_BLACK, WHITE } from './theme';

export interface SlideLogo {
  /** Always a PNG that we made: an SVG logo never gets into the slide itself. */
  dataUri: string;
  width: number;
  height: number;
  /** Colour of the plate under it, when it could vanish on the background. */
  plate: string | null;
  /** The picture has its own background, so its corners are rounded. */
  solid: boolean;
}

interface LoadedLogo {
  dataUri: string;
  width: number;
  height: number;
  solid: boolean;
  /** Colours that are seen, with how much of the logo they cover. */
  colours: { hex: string; share: number }[];
}

const MAX_WIDTH = 260;
const MAX_HEIGHT = 58;
/** Contrast below which a part of the logo is hard to see. */
const VISIBLE = 2.5;
const MAX_PIXELS = 40_000_000;
const DATA_URI = /^data:image\/(png|jpe?g|webp|gif|avif|svg\+xml)((?:;[\w=-]+)*),([\s\S]*)$/i;

const kept = new Map<string, Promise<LoadedLogo | null>>();
const MAX_KEPT = 20;

function decode(dataUri: string): Buffer | null {
  const match = DATA_URI.exec(dataUri.trim());
  if (!match) return null;
  const [, , options, data] = match;
  return /;base64/i.test(options!)
    ? Buffer.from(data!, 'base64')
    : Buffer.from(decodeURIComponent(data!), 'utf8');
}

async function load(dataUri: string): Promise<LoadedLogo | null> {
  try {
    const source = decode(dataUri);
    if (!source?.length) return null;
    // Twice the size it is shown at, so it stays sharp. Empty edges go, or a small logo in a big
    // empty square would be tiny.
    const big = await sharp(source, { limitInputPixels: MAX_PIXELS })
      .rotate()
      .resize(1200, 1200, { fit: 'inside' })
      .ensureAlpha()
      .toColourspace('srgb')
      .png()
      .toBuffer();
    const trimmed = await sharp(big)
      .trim({ threshold: 12 })
      .toBuffer()
      .catch(() => big);
    const { data, info } = await sharp(trimmed)
      .resize(MAX_WIDTH * 2, MAX_HEIGHT * 2, { fit: 'inside' })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const counts = new Map<number, number>();
    let seen = 0;
    for (let at = 0; at < data.length; at += info.channels) {
      if (data[at + 3]! < 128) continue;
      seen += 1;
      const key =
        ((data[at]! & 0xf0) << 16) | ((data[at + 1]! & 0xf0) << 8) | (data[at + 2]! & 0xf0);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if (seen < 20) return null;
    const png = await sharp(data, {
      raw: { width: info.width, height: info.height, channels: info.channels },
    })
      .png()
      .toBuffer();
    return {
      dataUri: `data:image/png;base64,${png.toString('base64')}`,
      width: info.width / 2,
      height: info.height / 2,
      solid: seen > (data.length / info.channels) * 0.97,
      colours: [...counts].map(([key, count]) => ({
        // The low half of each channel was dropped above; 0x0F of it keeps white white.
        hex: `#${(key | (key >> 4)).toString(16).padStart(6, '0')}`,
        share: count / seen,
      })),
    };
  } catch {
    // Not a picture after all: the slide shows the brand name.
    return null;
  }
}

/** The logo ready for a slide on this background, or null when there is none that can be drawn. */
export async function slideLogo(
  dataUri: string | null,
  background: string
): Promise<SlideLogo | null> {
  if (!dataUri) return null;
  const key = createHash('sha1').update(dataUri).digest('hex');
  let loading = kept.get(key);
  if (!loading) {
    if (kept.size >= MAX_KEPT) kept.clear();
    loading = load(dataUri);
    kept.set(key, loading);
  }
  const logo = await loading;
  if (!logo) return null;

  const visibleOn = (colour: string) =>
    logo.colours.reduce(
      (sum, { hex, share }) => sum + (contrast(hex, colour) >= VISIBLE ? share : 0),
      0
    );
  const { dataUri: png, width, height, solid } = logo;
  let plate: string | null = null;
  if (solid) {
    // A white box on a coloured slide looks like a mistake; a white plate looks meant.
    const white = logo.colours.reduce(
      (sum, { hex, share }) => sum + (contrast(hex, WHITE) < 1.15 ? share : 0),
      0
    );
    if (white > 0.35 && contrast(background, WHITE) > 1.05) plate = WHITE;
  } else if (visibleOn(background) < 0.9) {
    plate = visibleOn(WHITE) >= visibleOn(NEAR_BLACK) ? WHITE : NEAR_BLACK;
    // Not better than without: leave it as the client drew it.
    if (visibleOn(plate) <= visibleOn(background)) plate = null;
  }
  return { dataUri: png, width, height, plate, solid };
}
