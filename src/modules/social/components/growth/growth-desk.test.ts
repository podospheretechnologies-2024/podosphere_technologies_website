import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const { desk } = vi.hoisted(() => ({ desk: { data: {} as object } }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('../../hooks/use-client-scope', () => ({
  useClientScope: () => ({ selectedClientId: 'c', clients: [] }),
}));
vi.mock('./growth-api', async (original) => ({
  ...(await original<object>()),
  useGrowth: () => ({ data: desk.data, mutate: async () => {} }),
}));
vi.mock('./growth-tasks', () => ({ TodayTab: () => null, ReviewTab: () => null }));
import { GrowthDesk } from './growth-desk';

const html = (googleError: string | null, clientType = 'store') => {
  desk.data = {
    client: { id: 'c', name: 'C', clientType },
    range: { from: '2026-12-01', to: '2026-12-07', label: 'Last 7 days' },
    store: { connected: true, currency: 'INR' },
    settings: { targetRoas: 10 },
    adsVisible: true,
    adCurrency: 'INR',
    metaCurrency: 'INR',
    googleCurrency: 'INR',
    hasAds: true,
    hasMetaAds: true,
    hasGoogleAds: true,
    googleError,
    totals: {
      sales: 3000,
      spend: 1000,
      metaSpend: 1000,
      googleSpend: googleError ? null : 0,
      spendParts: [{ currency: 'INR', amount: 1000 }],
      roas: 3,
      shopifyRoas: 3,
    },
    campaigns: [],
    counts: {},
  };
  return renderToStaticMarkup(createElement(GrowthDesk));
};

describe('ad spend without the numbers of Google', () => {
  it('is not shown as if Google was in it', () => {
    const missing = html('Google Ads was last read on 1 Dec 2026.');
    expect(missing).toContain(
      'Google Ads numbers are missing, so ad spend is too low and ROAS can look too high.'
    );
    expect(missing).toContain('ad spend (Meta)');
    expect(html('Refused.', 'website')).toContain(
      'Google Ads numbers are missing, so ad spend is too low.'
    );
  });

  it('says nothing when all numbers are there', () => {
    expect(html(null)).toContain('ad spend (Meta + Google)');
    expect(html(null)).not.toContain('missing');
  });
});
