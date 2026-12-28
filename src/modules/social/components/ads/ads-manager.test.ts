import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AdsCampaignItem, AdsOverview } from '../../types/ads';
import { AdsManager } from './ads-manager';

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

const page = (over: Partial<AdsOverview> = {}) => {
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
    fetchedAt: '2026-12-26T06:30:00.000Z',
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
    })
  );
};

describe('AdsManager', () => {
  it('shows no score or count that Meta did not send, and when the numbers were read', () => {
    const html = page();
    expect(html).not.toMatch(/Opportunity score|Review and publish|Discard|just now/i);
    expect(html).toContain('Read from Meta at');
    expect(page({ fetchedAt: '' })).not.toContain('Read from Meta at');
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
