import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('@/modules/social/server/portal/portal-ads.service', () => ({ portalAdsService: {} }));
import { CampaignTable } from './portal-ads-panel';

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
