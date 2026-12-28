import { BIO_BLOCKS, BIO_FONT_STACKS, type BioBlock, type BioButtonStyle } from '../config/bio';
import type { BioLook, PublicBioPage } from '../types/bio';
import { contrast, mix, parseHexColour, readableOn, TEXT_CONTRAST } from './colour';

const plain = {
  buttonStyle: 'rounded',
  font: 'geist',
  logoUrl: null,
  coverUrl: null,
  socials: [],
} as const;

/** For a page that sells products but has no look of its own: colours close to its theme. */
const THEME_LOOKS: Record<string, BioLook> = {
  light: { ...plain, socials: [], background: '#F5F5F5', button: '#FFFFFF' },
  dark: { ...plain, socials: [], background: '#0A0A0A', button: '#262626' },
  brand: { ...plain, socials: [], background: '#7C3AED', button: '#FFFFFF' },
};

export function lookOf(page: Pick<PublicBioPage, 'look' | 'theme'>): BioLook {
  return page.look ?? THEME_LOOKS[page.theme] ?? THEME_LOOKS.light;
}

/** A page from before looks and products: it keeps the markup it always had. */
export function isClassicPage(page: Pick<PublicBioPage, 'look' | 'items'>): boolean {
  return page.look === null && page.items.length === 0;
}

/** Every block once: the stored order first, then what is not in it. */
export function blockOrder(stored: unknown): BioBlock[] {
  const known = Array.isArray(stored)
    ? stored.filter((block): block is BioBlock => BIO_BLOCKS.includes(block))
    : [];
  return [...new Set([...known, ...BIO_BLOCKS])];
}

const RADII: Record<BioButtonStyle, { button: string; photo: string }> = {
  rounded: { button: '14px', photo: '14px' },
  pill: { button: '999px', photo: '18px' },
  square: { button: '0px', photo: '0px' },
  outline: { button: '10px', photo: '10px' },
};

/** The strongest step towards the background that can still be read on it. */
function softInk(ink: string, background: string): string {
  for (let share = 0.4; share > 0; share -= 0.04) {
    const colour = mix(ink, background, share);
    if (contrast(colour, background) >= TEXT_CONTRAST) return colour;
  }
  return ink;
}

/**
 * All colours of the page as CSS variables. A client picks two; text on them is measured, so a
 * yellow button or a dark page stays readable.
 */
export function lookVariables(look: BioLook): Record<`--bio-${string}`, string> {
  const background = parseHexColour(look.background, '#FFFFFF');
  const button = parseHexColour(look.button, '#111111');
  const ink = readableOn(background);
  const outline = look.buttonStyle === 'outline';
  const seen = contrast(button, background) >= 1.35;
  const outlineInk = contrast(button, background) >= TEXT_CONTRAST ? button : ink;
  const radius = RADII[look.buttonStyle];
  return {
    '--bio-bg': background,
    '--bio-ink': ink,
    '--bio-soft': softInk(ink, background),
    '--bio-line': mix(background, ink, 0.14),
    '--bio-tint': mix(background, ink, 0.06),
    '--bio-button': outline ? 'transparent' : button,
    '--bio-button-ink': outline ? outlineInk : readableOn(button),
    '--bio-button-line': outline ? outlineInk : seen ? button : mix(background, ink, 0.2),
    '--bio-label': button,
    '--bio-label-ink': readableOn(button),
    '--bio-button-radius': radius.button,
    '--bio-photo-radius': radius.photo,
    '--bio-font': BIO_FONT_STACKS[look.font],
  };
}
