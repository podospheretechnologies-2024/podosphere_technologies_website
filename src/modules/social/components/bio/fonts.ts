import { Plus_Jakarta_Sans } from 'next/font/google';

/**
 * The font of the marketing site, for bio pages that chose it. Not loaded ahead: a page that uses
 * another font never downloads it. Goes on an element around the page (BIO_JAKARTA_VARIABLE).
 */
export const bioJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-bio-jakarta',
  display: 'swap',
  preload: false,
});
