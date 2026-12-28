import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PublicBioPage } from '@/modules/social/types/bio';

const later = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ after: (run: () => Promise<void>) => later.push(run) }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('404');
  },
}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('@/modules/social/components/bio/fonts', () => ({ bioJakarta: { variable: 'jakarta' } }));
vi.mock('@/modules/social/server/bio-pages/bio-public.service', () => ({
  bioPublicService: { getPage: vi.fn(), recordView: vi.fn() },
}));
vi.mock('@/modules/social/server/bio-pages/bio-prices.service', () => ({ refreshPrices: vi.fn() }));

import { refreshPrices } from '@/modules/social/server/bio-pages/bio-prices.service';
import { bioPublicService } from '@/modules/social/server/bio-pages/bio-public.service';
import BioPage, { generateMetadata } from './page';

const classic: PublicBioPage = {
  title: 'Old page',
  headline: null,
  avatarUrl: null,
  theme: 'light',
  links: [],
  look: null,
  layout: ['shop', 'posts', 'links'],
  noindex: true,
  items: [],
};
const sells: PublicBioPage = {
  ...classic,
  title: 'Brand',
  noindex: false,
  items: [
    {
      id: 'i1',
      kind: 'product',
      title: 'Vase',
      imageUrl: 'https://cdn.shopify.com/vase.jpg',
      price: { state: 'ask' },
    },
  ],
};
const props = { params: Promise.resolve({ slug: 'x' }) };
const answer = (page: PublicBioPage, pricesAreOld = false) =>
  vi.mocked(bioPublicService.getPage).mockResolvedValue({ id: 'p1', page, pricesAreOld });

beforeEach(() => {
  vi.clearAllMocks();
  later.length = 0;
});

it('keeps an old page out of search results and with the title it had', async () => {
  answer(classic);
  expect(await generateMetadata(props)).toMatchObject({
    title: 'Old page',
    robots: { index: false },
  });
});

it('gives a page that sells its own title, a picture to share, and search when it is allowed', async () => {
  answer(sells);
  expect(await generateMetadata(props)).toMatchObject({
    title: { absolute: 'Brand' },
    openGraph: { title: 'Brand', images: ['https://cdn.shopify.com/vase.jpg?width=1200'] },
    robots: { index: true },
  });
  const coverUrl = '/api/social/media/files/cover.jpg';
  const look = {
    background: '#FFFFFF',
    button: '#111111',
    buttonStyle: 'pill',
    font: 'geist',
    logoUrl: null,
    coverUrl,
    socials: [],
  } as const;
  answer({ ...sells, look: { ...look, socials: [] } });
  const { openGraph } = await generateMetadata(props);
  expect(openGraph?.images).toEqual([`https://social.example.com${coverUrl}`]);
});

it('answers first and reads old prices after; a shop that is down changes nothing', async () => {
  answer(sells, true);
  vi.mocked(refreshPrices).mockRejectedValue(new Error('Shopify is down'));
  vi.mocked(bioPublicService.recordView).mockRejectedValue(new Error('database is busy'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  expect(renderToStaticMarkup(await BioPage(props))).toContain('See price');
  expect(refreshPrices).not.toHaveBeenCalled();
  for (const run of later) await expect(run()).resolves.toBeUndefined();
  expect(refreshPrices).toHaveBeenCalledWith('p1');
  expect(warn).toHaveBeenCalled();
});

it('asks for no prices while they are fresh, and is not found without a page', async () => {
  answer(sells);
  await BioPage(props);
  expect(later).toHaveLength(1);
  vi.mocked(bioPublicService.getPage).mockResolvedValue(null);
  await expect(BioPage(props)).rejects.toThrow('404');
});
