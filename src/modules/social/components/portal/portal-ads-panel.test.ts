import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

const { summary } = vi.hoisted(() => ({ summary: vi.fn() }));
vi.mock('@/modules/social/server/portal/portal-ads.service', () => ({
  portalAdsService: { summary },
}));
vi.mock('@/shared/server/org-time-zone', () => ({ orgTimeZone: async () => 'Asia/Kolkata' }));
import { CampaignTable, PortalAdsPanel } from './portal-ads-panel';

const row = { name: 'Banarasi', spend: null, currency: 'INR', impressions: 5, clicks: 4 };
const html = (leads: number, purchases: number | null) =>
  renderToStaticMarkup(
    createElement(CampaignTable, { rows: [{ ...row, leads, purchases }], showSpend: false })
  );

it('names leads and purchases on Meta, and results on Google', () => {
  const meta = html(0, 60);
  expect(meta).toMatch(/Leads<\/th><th[^>]*>Purchases<\/th>/);
  expect(meta).toContain('>60</td>');
  expect(meta).not.toContain('Results');
  const google = html(7, null);
  expect(google).toContain('Results');
  expect(google).not.toMatch(/Leads|Purchases/);
});

it('says from when the Google numbers are, once they are older than 24 hours', async () => {
  const hour = 3_600_000;
  const page = async (age: number, error: string | null = null) => {
    summary.mockResolvedValue({
      since: '2026-11-29',
      until: '2026-12-28',
      showSpend: true,
      meta: { accounts: [], campaigns: [] },
      google: {
        accounts: [{ name: 'Shop', currency: 'INR' }],
        spend: 10,
        impressions: null,
        clicks: 0,
        conversions: 1,
        campaigns: [],
        error,
        readAt: new Date(Date.now() - age).toISOString(),
      },
    });
    return renderToStaticMarkup(await PortalAdsPanel({ organizationId: 'o', customerId: 'c' }));
  };
  expect(await page(23 * hour)).not.toContain('numbers are from');
  expect(await page(25 * hour)).toMatch(/Google Ads numbers are from \d+ \w+ 20\d\d, /);
  const failed = await page(25 * hour, 'RESOURCE_EXHAUSTED: developer token 123');
  expect(failed).not.toContain('RESOURCE_EXHAUSTED');
});

it('shows dashes, not zeros, while the Meta numbers are not here', async () => {
  const unknown = { spend: null, impressions: null, clicks: null, leads: null, purchases: null };
  summary.mockResolvedValue({
    since: '2026-11-29',
    until: '2026-12-28',
    showSpend: true,
    meta: {
      ...unknown,
      accounts: [{ name: 'Shop', currency: 'INR' }],
      spendParts: [],
      costPerLead: null,
      campaigns: [],
      incomplete: true,
    },
    google: { accounts: [], campaigns: [], readAt: null },
  });
  const page = renderToStaticMarkup(await PortalAdsPanel({ organizationId: 'o', customerId: 'c' }));
  expect(page.match(/>—</g)).toHaveLength(4);
  expect(page).toContain('Not all Meta numbers');
  expect(page).not.toMatch(/>0<|Top Meta campaigns/);
});
