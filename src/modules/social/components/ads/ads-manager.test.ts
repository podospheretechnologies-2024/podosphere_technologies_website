import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AdsCampaignItem, AdsExtraMetrics, AdsOverview } from '../../types/ads';
import { AdsManager, campaignToRow } from './ads-manager';

const campaign = (id: string, spend: number, leads: number): AdsCampaignItem => ({
  id,
  name: `Campaign ${id}`,
  status: 'ACTIVE',
  objective: 'OUTCOME_LEADS',
  budgetAmount: null,
  budgetType: null,
  budgetLabel: null,
  spend,
  impressions: 1000,
  clicks: 10,
  ctr: 1,
  cpc: 1,
  leads,
  costPerLead: leads ? spend / leads : null,
  landingPageViews: 0,
  reach: 500,
  frequency: 2,
  cpm: 1,
  linkClicks: 5,
  startsAt: null,
  endsAt: null,
  attributionLabel: null,
  bidStrategyLabel: null,
  recommendations: 0,
});

const page = (
  over: Partial<AdsOverview> = {},
  props: Partial<Parameters<typeof AdsManager>[0]> = {}
) => {
  const account = {
    id: 'act_1',
    name: 'Ads',
    currency: 'INR',
    status: 1,
    amountSpent: 0,
    hasToken: true,
    refreshNeeded: false,
  };
  const data: AdsOverview = {
    account,
    datePreset: 'last_30d',
    readAt: '2026-12-26T06:30:00.000Z',
    refreshing: false,
    notice: null,
    savedFrom: null,
    since: '2026-11-27',
    until: '2026-12-26',
    totals: {
      spend: 400,
      impressions: 2000,
      reach: 900,
      clicks: 20,
      ctr: 1,
      cpc: 20,
      leads: 4,
      costPerLead: 100,
    },
    daily: [],
    campaigns: [campaign('a', 300, 4), campaign('b', 100, 0)],
    adSets: [],
    ads: [],
    leads: [],
    liveAds: [],
    ...over,
  };
  const none = () => undefined;
  return renderToStaticMarkup(
    createElement(AdsManager, {
      data,
      accounts: [account],
      accountId: account.id,
      onAccountChange: none,
      datePreset: 'last_30d',
      since: '',
      until: '',
      onSelectPreset: none,
      onSince: none,
      onUntil: none,
      onSelectDetail: none,
      canChangeStatus: true,
      ...props,
    })
  );
};

describe('AdsManager', () => {
  it('shows no score or count that Meta did not send, and when the numbers were read', () => {
    const html = page();
    expect(html).not.toMatch(/Opportunity score|Review and publish|Discard|just now/i);
    expect(html).toMatch(/<time dateTime="2026-12-26T06:30:00.000Z" title="[^"]+">Updated /);
    expect(page({ readAt: null })).toContain('Not read yet');
  });

  it('keeps the numbers and says in one line why a refresh did nothing', () => {
    const notice = 'These are the newest numbers. Meta can be asked again in 3 minutes.';
    const html = page({ notice }, { onRefresh: () => undefined });
    expect(html).toContain('₹400.00');
    expect(html).toContain(notice);
    expect(html).toContain('Refresh</button>');
    const failed = page({ notice }, { refreshError: 'No connection.' });
    expect(failed).toContain('Could not read new numbers. No connection.');
    expect(failed).toContain('₹400.00');
  });

  it('takes landing page views that were not read as unknown, and a real 0 as 0', () => {
    const views = (landingPageViews: number | null) =>
      campaignToRow({
        ...campaign('a', 300, 4),
        extra: { landingPageViews } as unknown as AdsExtraMetrics,
      }).landingPageViews;
    expect(views(null)).toBeNull();
    expect(views(0)).toBe(0);
    expect(campaignToRow(campaign('b', 0, 0)).landingPageViews).toBe(0);
  });

  it('shows a dash for a reach that is not known', () => {
    const cells = (reach: number | null) =>
      page({ campaigns: [{ ...campaign('a', 300, 4), reach }] }).match(/>—</g)?.length ?? 0;
    expect(cells(null)).toBe(cells(0) + 1);
  });

  it('shows dashes, never 0, for dates of which nothing is saved', () => {
    const zero = { ...campaign('a', 0, 0), impressions: 0, clicks: 0, reach: null };
    const totals = { spend: 0, impressions: 0, reach: null, clicks: 0, ctr: 0, cpc: 0, leads: 0 };
    const over = { campaigns: [zero], totals: { ...totals, costPerLead: null } };
    expect(page(over)).toContain('₹0.00');
    expect(page({ ...over, savedFrom: '2026-12-27', notSaved: true })).not.toContain('₹0.00');
  });

  it('says "in Meta" on the buttons that leave the app', () => {
    const html = page();
    expect(html).toContain('Create in Meta ↗');
    expect(html).toContain('Open in Meta ↗');
    expect(html).not.toMatch(/Duplicate<|A\/B test<|Grouping/);
  });

  it('keeps the columns of today: the new ones are off until someone ticks them', () => {
    const html = page();
    expect(html).toContain('Amount spent');
    expect(html).not.toMatch(/ROAS|ThruPlays|Quality ranking|Results by goal/);
  });

  it('divides the whole spend by all results in the footer, like the overview card', () => {
    const footer = page().split('<tfoot')[1];
    expect(footer).toContain('₹400.00');
    expect(footer).toContain('₹100.00');
    expect(footer).toContain('2 campaigns');
  });
});
