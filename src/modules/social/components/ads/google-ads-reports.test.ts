import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GoogleAdsReport, GoogleAdsReportView } from '../../types/google-ads';
import type { AdsChangeLogItem } from '../../types/ads';
import { googleAdsReportUrl, isGoogleAdsReportOf } from '../../hooks/use-google-ads';
import { budgetChangeText, excludeText, statusChangeText } from './ads-change-dialog';
import { AdsChangeTable } from './ads-change-log';
import { effectText, GoogleAdsReportTable, shareText } from './google-ads-reports';

const numbers = { spend: 50, impressions: 9, clicks: 4, conversions: 2, costPerConversion: 25 };
const place = { campaignId: '10', campaignName: 'Diwali', adGroupId: '20', adGroupName: 'Sweets' };
const term = {
  ...numbers,
  ...place,
  term: 'free sweets',
  keyword: 'sweets',
  matchType: 'BROAD',
  moreKeywords: 0,
};

const html = <V extends GoogleAdsReportView>(
  view: V,
  rows: GoogleAdsReport<V>['rows'],
  onChange?: () => void
) =>
  renderToStaticMarkup(
    // createElement loses the link between the view and its rows.
    createElement(GoogleAdsReportTable as never, {
      view,
      report: { rows, note: null },
      currency: 'INR',
      campaigns: [{ id: '10', name: 'Diwali' }],
      onChange,
    })
  );

describe('Google tables', () => {
  it('offers to exclude a term to an admin only, and not twice', () => {
    const open = [{ ...term, status: 'NONE' }];
    expect(html('search_terms', open, () => {})).toContain('>Exclude<');
    expect(html('search_terms', open)).not.toContain('>Exclude<');
    const done = [{ ...term, status: 'EXCLUDED' }];
    expect(html('search_terms', done, () => {})).not.toContain('>Exclude<');
  });

  it('says how many more keywords brought a search', () => {
    const row = { ...term, status: 'NONE' };
    expect(html('search_terms', [{ ...row, moreKeywords: 2 }])).toContain('Broad, and 2 more');
    expect(html('search_terms', [row])).not.toContain('more');
  });

  it('reads suggestions and form answers once, whatever dates are chosen', () => {
    const week = { mode: 'range', since: '2026-12-01', until: '2026-12-07' } as const;
    expect(googleAdsReportUrl('1', 'leads', week)).toMatch(/\/1\/report\?view=leads$/);
    expect(googleAdsReportUrl('1', 'recommendations', week)).not.toContain('since');
    expect(googleAdsReportUrl('1', 'devices', week)).toContain('&since=2026-12-01');
  });

  it('finds every table of the changed account, and only those', () => {
    const date = { mode: 'preset', datePreset: 'last_7d' } as const;
    const isOf = isGoogleAdsReportOf('1');
    expect(isOf([googleAdsReportUrl('1', 'keywords', date), 'scope'])).toBe(true);
    expect(isOf([googleAdsReportUrl('1', 'leads', date), 'scope'])).toBe(true);
    expect(isOf([googleAdsReportUrl('12', 'keywords', date), 'scope'])).toBe(false);
    expect(isOf(['/api/social/ads/google/accounts/1/change-log', 'scope'])).toBe(false);
    expect(isOf(undefined)).toBe(false);
  });

  it('names the campaign of a suggestion and has no button to apply it', () => {
    const effect = { clicks: 5, spend: 80, conversions: 0 };
    const out = html(
      'recommendations',
      [{ type: 'Campaign budget', campaignIds: ['10', '11'], effect }],
      () => {}
    );
    expect(out).toContain('Diwali, Campaign 11');
    expect(out).toContain('+5 clicks, +₹80.00 spend a week');
    expect(out).not.toContain('<button');
    expect(effectText(null, 'INR')).toBe('No estimate');
  });

  it('does not show an edge value of Google as an exact share', () => {
    expect(shareText(0.0999)).toBe('Below 10%');
    expect(shareText(0.9001)).toBe('Above 90%');
    expect(shareText(0.42)).toBe('42.0%');
    expect(shareText(null)).toBe('–');
  });
});

describe('questions before a change in Google Ads', () => {
  it('speaks of Google and of ad groups', () => {
    const change = {
      type: 'status' as const,
      kind: 'adset' as const,
      ids: ['20'],
      names: ['Sweets'],
      status: 'ACTIVE' as const,
    };
    expect(statusChangeText(change, 'google')).toMatchObject({
      title: 'Turn on this ad group?',
      line: 'This starts spending again.',
    });
    const { lines } = budgetChangeText(300, 500, 'INR', 'google');
    expect(lines.at(-1)).toBe('This changes real spend in Google Ads.');
    expect(lines.join()).not.toContain('Meta');
    expect(budgetChangeText(300, 601, 'INR', 'google').problem).toContain('₹600');
  });

  it('says what an excluded term stops, and warns when it is a keyword', () => {
    const change = {
      type: 'exclude' as const,
      term: 'free sweets',
      isKeyword: true,
      campaign: { id: '10', name: 'Diwali' },
      adGroup: { id: '20', name: 'Sweets' },
    };
    const lines = excludeText(change, 'campaign', 'EXACT');
    expect(lines[0]).toContain('Ads in Diwali no longer show');
    expect(lines[1]).toContain('one of your keywords');
    expect(excludeText({ ...change, isKeyword: false }, 'ad_group', 'PHRASE')).toHaveLength(2);
  });
});

describe('log of Google changes', () => {
  it('sends people to Google Ads, not to Meta', () => {
    const item: AdsChangeLogItem = {
      id: '1',
      action: 'exclude_term',
      level: 'ad_group',
      entityId: '20',
      entityName: 'Sweets',
      before: {},
      after: { term: 'free sweets', matchType: 'EXACT' },
      created: [{ level: 'negative', id: '20~55' }],
      result: 'unsure',
      error: null,
      createdAt: '2026-12-26T06:30:00.000Z',
      userName: 'Asha',
    };
    const out = renderToStaticMarkup(
      createElement(AdsChangeTable, { changes: [item], currency: 'INR', platform: 'google' })
    );
    expect(out).toContain('Excluded search term · Ad group');
    expect(out).toContain('&quot;free sweets&quot;, exact match');
    expect(out).toContain('Check in Google Ads');
    expect(out).toContain('Negative keyword 20~55');
    expect(out).not.toContain('Meta');
  });
});
