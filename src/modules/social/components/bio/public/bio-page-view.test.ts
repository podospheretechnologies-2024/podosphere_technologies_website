import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { BioLook, PublicBioItem, PublicBioPage } from '../../../types/bio';
import { BioPageView } from './bio-page-view';

const base: PublicBioPage = {
  title: 'Rang Mahal',
  headline: 'Handloom from Jaipur',
  avatarUrl: null,
  theme: 'light',
  links: [
    { id: 'l1', label: 'Shop' },
    { id: 'l2', label: 'दुकान' },
  ],
  look: null,
  layout: ['shop', 'posts', 'links'],
  noindex: true,
  sells: false,
  items: [],
};
const look: BioLook = {
  background: '#FBF5EC',
  button: '#7B1F33',
  buttonStyle: 'pill',
  font: 'jakarta',
  logoUrl: null,
  coverUrl: null,
  socials: [{ network: 'instagram', url: 'https://instagram.com/x' }],
};
const price = {
  state: 'price',
  price: '₹799',
  from: false,
  oldPrice: '₹999',
  percent: 20,
  soldOut: false,
} as const;
const item = (part: Partial<PublicBioItem> = {}): PublicBioItem => ({
  id: 'i1',
  kind: 'product',
  title: 'हल्दी चंदन उबटन',
  imageUrl: 'https://cdn.shopify.com/a.jpg',
  price,
  ...part,
});
const html = (part: Partial<PublicBioPage> = {}) =>
  renderToStaticMarkup(
    createElement(BioPageView, { page: { ...base, sells: Boolean(part.items?.length), ...part } })
  );

describe('a page from before looks and products', () => {
  // Checked against the page as it was when this was written. A change here changes live pages.
  it.each(['light', 'dark', 'brand'])('stays exactly as it was: %s', (theme) => {
    expect(html({ theme })).toMatchSnapshot();
    expect(html({ theme, avatarUrl: 'https://x.example/a.png', links: [] })).toMatchSnapshot();
  });
});

describe('a page that sells', () => {
  it('shows photo, name and prices, and says nothing about where a tap goes', () => {
    const out = html({ look, items: [item()] });
    expect(out).toContain('href="/bi/i1"');
    expect(out).toMatch(/₹799.*Old price .*<s>₹999<\/s>/);
    expect(out).toContain('20% off');
    expect(out).toMatch(/loading="lazy"/);
    expect(out).toMatch(/srcSet="[^"]*width=240 240w/i);
    expect(out).toContain('sizes=');
    expect(out).toContain('aria-label="Instagram"');
    expect(out).not.toContain('<script');
  });

  it('is honest about prices', () => {
    expect(html({ look, items: [item({ price: { state: 'ask' } })] })).toMatch(/See price/);
    const soldOut = html({ look, items: [item({ price: { ...price, soldOut: true } })] });
    expect(soldOut).toContain('Sold out');
    expect(soldOut).not.toContain('% off');
    const from = { ...price, from: true, oldPrice: null, percent: null };
    expect(html({ look, items: [item({ kind: 'post', price: from })] })).toContain('From ₹799');
    expect(html({ look, items: [item({ kind: 'post', price: null })] })).toContain('Open');
  });

  it('stands without a photo, a look or a link, in the chosen order', () => {
    expect(html({ items: [item({ imageUrl: null })], links: [] })).toMatch(/<svg.*हल्दी/);
    expect(html({ look, links: [] })).toContain('Nothing here yet.');
    const order = (layout: PublicBioPage['layout']) => {
      const out = html({ look, layout, items: [item(), item({ id: 'i2', kind: 'post' })] });
      return ['/bi/i1', '/bi/i2', '/bl/l1'].sort((a, b) => out.indexOf(a) - out.indexOf(b));
    };
    expect(order(['shop', 'posts', 'links'])).toEqual(['/bi/i1', '/bi/i2', '/bl/l1']);
    expect(order(['links', 'posts', 'shop'])).toEqual(['/bl/l1', '/bi/i2', '/bi/i1']);
  });

  it('keeps its look when the shop sells nothing on it any more', () => {
    const out = html({ sells: true, items: [] });
    expect(out).toContain('--bio-bg');
    expect(out).toContain('href="/bl/l1"');
    expect(html({ sells: false, items: [] })).not.toContain('--bio-bg');
  });

  it('loads small copies of pictures from the media library', () => {
    const own = '/api/social/media/files/2026/12/a.png';
    const pictures = { ...look, coverUrl: own };
    const out = html({ look: pictures, avatarUrl: own, items: [item({ imageUrl: own })] });
    expect(out).toContain(`srcSet="${own}?w=720 720w, ${own}?w=1200 1200w"`);
    expect(out).toContain(`src="${own}?w=360"`);
    expect(out).not.toContain(`"${own}"`);
    expect(html({ look: { ...look, logoUrl: own } })).toContain(`src="${own}?w=720"`);
  });

  it('uses the first letter as people see it', () => {
    expect(html({ look, title: 'श्री वस्त्र' })).toContain('>श्री</span>');
  });
});
