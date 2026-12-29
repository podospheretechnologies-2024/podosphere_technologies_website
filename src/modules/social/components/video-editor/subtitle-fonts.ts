import { Baloo_2, Courier_Prime, Khand, Poppins } from 'next/font/google';
import type { SubtitleFont } from '../../config/subtitle-styles';
import { subtitleFont, type SubtitleLook } from '../../lib/video-editor/draw-subtitles';

// All but the typewriter have Hindi letters of their own; it borrows them from the first one.
const poppins = Poppins({
  weight: ['700', '800'],
  subsets: ['latin', 'latin-ext', 'devanagari'],
  preload: false,
});
const baloo = Baloo_2({ weight: '800', subsets: ['latin', 'devanagari'], preload: false });
const khand = Khand({ weight: '700', subsets: ['latin', 'devanagari'], preload: false });
const courier = Courier_Prime({ weight: '700', subsets: ['latin'], preload: false });

const clean = `${poppins.style.fontFamily}, "Noto Sans Devanagari", "Nirmala UI", "Kohinoor Devanagari", sans-serif`;

export const SUBTITLE_FONTS: Record<SubtitleFont, string> = {
  clean,
  round: `${baloo.style.fontFamily}, ${clean}`,
  tall: `${khand.style.fontFamily}, ${clean}`,
  typed: `${courier.style.fontFamily}, ${clean}`,
};

/** A canvas does not wait for a font. This does, for the letters that are really in the text. */
export async function loadSubtitleFonts(look: SubtitleLook, text: string): Promise<void> {
  await document.fonts.load(subtitleFont(look, 40), text || 'a').catch(() => []);
}

/** Loads the fonts and draws again whenever one has arrived. Returns the way to stop that. */
export function redrawWithFonts(look: SubtitleLook, text: string, draw: () => void): () => void {
  document.fonts.addEventListener('loadingdone', draw);
  void loadSubtitleFonts(look, text).then(draw);
  return () => document.fonts.removeEventListener('loadingdone', draw);
}
