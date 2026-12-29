import 'server-only';
import { gunzipSync } from 'node:zlib';
import { create, type Font } from 'fontkit';
import { POPPINS_500 } from './fonts/poppins-500';
import { POPPINS_600 } from './fonts/poppins-600';
import { POPPINS_700 } from './fonts/poppins-700';

export type FontWeight = 500 | 600 | 700;

const DATA: Record<FontWeight, string> = { 500: POPPINS_500, 600: POPPINS_600, 700: POPPINS_700 };
const loaded = new Map<FontWeight, Font>();

/** Opened on first use and kept: opening takes longer than drawing a slide. */
export function slideFont(weight: FontWeight): Font {
  let font = loaded.get(weight);
  if (!font) {
    font = create(gunzipSync(Buffer.from(DATA[weight], 'base64')));
    loaded.set(weight, font);
  }
  return font;
}
