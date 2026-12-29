import 'server-only';
import sharp from 'sharp';
import { SLIDE_HEIGHT, SLIDE_LIMITS, SLIDE_WIDTH, type SlideLook } from '../../../config/ai-team';
import type { TeamSlide } from '../../../types/ai-team';
import type { BrandVisuals } from '../../media/template-renderer';
import {
  type BuiltSlide,
  buildSlide,
  cleanSlide,
  FOOTER_MIDDLE,
  footerText,
  SAFE,
} from './layouts';
import { slideLogo, type SlideLogo } from './logo';
import { slideTheme } from './theme';

export interface RenderSlideInput {
  slide: TeamSlide;
  /** From 0. */
  index: number;
  total: number;
  look: SlideLook;
  brand: BrandVisuals;
}

function drawLogo(logo: SlideLogo): string {
  const top = FOOTER_MIDDLE - logo.height / 2;
  const PLATE_X = 18;
  const PLATE_Y = 11;
  const left = SAFE + (logo.plate ? PLATE_X : 0);
  const plate = logo.plate
    ? `<rect x="${SAFE}" y="${top - PLATE_Y}" width="${logo.width + PLATE_X * 2}" height="${logo.height + PLATE_Y * 2}" rx="18" fill="${logo.plate}"/>`
    : '';
  const round = logo.solid && !logo.plate;
  return (
    plate +
    (round
      ? `<clipPath id="logo"><rect x="${left}" y="${top}" width="${logo.width}" height="${logo.height}" rx="12"/></clipPath>`
      : '') +
    `<image href="${logo.dataUri}" x="${left}" y="${top}" width="${logo.width}" height="${logo.height}"` +
    `${round ? ' clip-path="url(#logo)"' : ''}/>`
  );
}

/**
 * One slide as a PNG of 1080 x 1350. The picture has only outlines, plain colours and our own copy of
 * the logo: no text element, no outside address, nothing of the input as markup.
 */
export async function renderSlide(input: RenderSlideInput): Promise<Buffer> {
  const { slide, index, total, look, brand } = input;
  const theme = slideTheme(look, brand);
  const logo = await slideLogo(brand.logoDataUri, theme.bg);
  const built = buildSlide({ slide: cleanSlide(slide), theme, index, total });
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SLIDE_WIDTH}" height="${SLIDE_HEIGHT}" viewBox="0 0 ${SLIDE_WIDTH} ${SLIDE_HEIGHT}">` +
    `<defs><filter id="soft" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur stdDeviation="22"/></filter></defs>` +
    `<rect width="${SLIDE_WIDTH}" height="${SLIDE_HEIGHT}" fill="${theme.bg}"/>` +
    built.svg +
    (logo ? drawLogo(logo) : '') +
    footerText(logo ? null : brand.brandName, { index, total, theme }) +
    '</svg>';
  return sharp(Buffer.from(svg)).removeAlpha().png({ compressionLevel: 8 }).toBuffer();
}

const FIELD_WORDS: Record<BuiltSlide['cut'][number], string> = {
  label: 'The label',
  title: 'The title',
  text: 'The text',
  list: 'The list',
  'left label': 'The label on the left',
  'left text': 'The text on the left',
  'right label': 'The label on the right',
  'right text': 'The text on the right',
};

/** Any colours do: they do not change where text goes, except a boxed highlight, which needs most. */
const CHECK_THEME = slideTheme('brand', {
  brandName: '',
  logoDataUri: null,
  primary: '#000000',
  accent: '#000000',
  text: '#FFFFFF',
  mutedText: '#FFFFFF',
});

/**
 * What a person should change before this slide is used, in plain words: text that is cut because it
 * does not fit, and letters that the font cannot draw. Empty when the slide shows everything.
 */
export function slideProblems(slide: TeamSlide): string[] {
  const clean = cleanSlide(slide);
  const problems = buildSlide({ slide: clean, theme: CHECK_THEME, index: 0, total: 2 }).cut.map(
    (name) => `${FIELD_WORDS[name]} is too long for the slide and is cut. Make it shorter.`
  );
  if (clean.itemsLeftOut) {
    problems.push(`The list has more than ${SLIDE_LIMITS.items} points. The rest is left out.`);
  }
  const { layout, items, leftLabel, leftText, rightLabel, rightText } = clean;
  const shown = [
    clean.label,
    clean.title,
    clean.text,
    ...(layout === 'list' || layout === 'steps' ? items : []),
    ...(layout === 'compare' ? [leftLabel, leftText, rightLabel, rightText] : []),
  ];
  const missing = [...new Set(shown.flatMap((part) => part.missing))];
  if (missing.length > 0) {
    const some = missing.slice(0, 8).join(' ');
    problems.push(
      `The slide font cannot draw ${some}${missing.length > 8 ? ' and more' : ''}, so ${missing.length === 1 ? 'it is' : 'they are'} left out.`
    );
  }
  return problems;
}
