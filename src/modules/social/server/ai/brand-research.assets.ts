import 'server-only';
import sharp from 'sharp';
import { fetchPublicUrl, readBytesLimited, readTextLimited } from '@/shared/server/public-fetch';
import { detectFileType } from '../media/detect-file-type';
import {
  areSimilar,
  isNeutral,
  parseColour,
  toHex,
  type FoundColour,
  type FoundLogo,
} from './brand-research.site';

/** Loads the pictures and the manifest a website points to. Every address goes through fetchPublicUrl. */

const TIMEOUT_MS = 5_000;
// The same limit as for the logo on a picture template: a larger file could not be used there.
const PICTURE_MAX_BYTES = 2 * 1024 * 1024;
const MANIFEST_MAX_BYTES = 100 * 1024;
// A small file can unpack to gigabytes, so the size in pixels has a limit too.
const PICTURE_LIMITS = { limitInputPixels: 25_000_000, failOn: 'error' } as const;
/** Smaller is a tracking pixel or a placeholder. */
const MIN_WIDTH = 16;
// Told by the first bytes, never by the content type: an SVG from a stranger must not reach sharp.
const READABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);
const UNREADABLE_BUT_FINE = /^image\/(svg\+xml|x-icon|vnd\.microsoft\.icon)$/;

const SAMPLE_SIZE = 48;
const MAX_LOGO_COLOURS = 3;
const SAME_SHADE_DISTANCE = 50;
/** Less of the logo than this is an edge or a speck. */
const MIN_SHARE = 0.04;

export interface LoadedLogo extends FoundLogo {
  /** Its main colours, the strongest first. Empty for a black, white or grey logo. */
  colours: string[];
}

// Adapted from OpenBrand (MIT), extractColors; see THIRD_PARTY_NOTICES.md. Unlike there, see-through
// pixels do not count, the whole logo is sampled instead of its middle, and close shades are one colour.
async function mainColours(picture: Buffer): Promise<string[]> {
  const { data, info } = await sharp(picture, PICTURE_LIMITS)
    .resize(SAMPLE_SIZE, SAMPLE_SIZE, { fit: 'fill', kernel: 'nearest' })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .timeout({ seconds: 3 })
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) return [];

  let total = 0;
  const weights = new Map<string, number>();
  for (let at = 0; at < data.length; at += 4) {
    const channels = [...data.subarray(at, at + 3)];
    const hex = data[at + 3] < 128 ? null : toHex(channels);
    if (!hex) continue;
    const max = Math.max(...channels);
    const saturation = max === 0 ? 0 : (max - Math.min(...channels)) / max;
    const weight = 1 + saturation * 3;
    total += weight;
    if (!isNeutral(hex)) weights.set(hex, (weights.get(hex) ?? 0) + weight);
  }

  const shades: { hex: string; weight: number }[] = [];
  for (const [hex, weight] of [...weights].sort((a, b) => b[1] - a[1])) {
    const same = shades.find((shade) => areSimilar(shade.hex, hex, SAME_SHADE_DISTANCE));
    if (same) same.weight += weight;
    else shades.push({ hex, weight });
  }
  return shades
    .filter((shade) => shade.weight / total >= MIN_SHARE)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, MAX_LOGO_COLOURS)
    .map((shade) => shade.hex);
}

/** Null when the address gives no picture the app could use as a logo. */
export async function loadLogo(logo: FoundLogo): Promise<LoadedLogo | null> {
  const { response } = await fetchPublicUrl(logo.url, {
    headers: { Accept: 'image/*' },
    timeoutMs: TIMEOUT_MS,
  });
  const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!response.ok || !type.startsWith('image/')) {
    await response.body?.cancel();
    return null;
  }
  const picture = await readBytesLimited(response, PICTURE_MAX_BYTES + 1);
  if (picture.byteLength === 0 || picture.byteLength > PICTURE_MAX_BYTES) return null;
  if (!READABLE.has(detectFileType(picture)?.mimeType ?? '')) {
    return UNREADABLE_BUT_FINE.test(type) ? { ...logo, colours: [] } : null;
  }

  const { width } = await sharp(picture, PICTURE_LIMITS).metadata();
  if (width < MIN_WIDTH || width > (logo.maxWidth ?? Infinity)) return null;
  // Decoding also proves that the file is whole.
  return { ...logo, colours: await mainColours(picture) };
}

/** The colours of the surest logo that has any. A share image is often a photo, so it does not count. */
export function logoColours(logos: LoadedLogo[]): FoundColour[] {
  const logo = logos.find(({ from, colours }) => from !== 'share image' && colours.length > 0);
  const from = logo?.from === 'site icon' ? 'from the site icon' : 'from the logo';
  return (logo?.colours ?? []).map((hex) => ({ hex, from }));
}

// Adapted from OpenBrand (MIT), extractColors; see THIRD_PARTY_NOTICES.md. Without background_color,
// which is the colour behind a loading page, and without the black and white that builders fill in.
export async function loadManifestColours(url: string): Promise<FoundColour[]> {
  const { response } = await fetchPublicUrl(url, { timeoutMs: TIMEOUT_MS });
  if (!response.ok) {
    await response.body?.cancel();
    return [];
  }
  const manifest: unknown = JSON.parse(await readTextLimited(response, MANIFEST_MAX_BYTES));
  const colour = (manifest as { theme_color?: unknown } | null)?.theme_color;
  const hex = typeof colour === 'string' ? parseColour(colour) : null;
  return hex && !isNeutral(hex) ? [{ hex, from: 'from the web app settings' }] : [];
}
