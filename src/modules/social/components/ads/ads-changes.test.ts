import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { fromMetaMinorUnits, toMetaMinorUnits } from '../../config/ads';
import type { AdsChangeLogItem } from '../../types/ads';
import { budgetChangeText, statusChangeText, statusResultText } from './ads-change-dialog';
import { AdsChangeTable, changeText } from './ads-change-log';
import {
  EMPTY_LEAD_CAMPAIGN,
  leadCampaignProblem,
  LeadCampaignSummary,
  type LeadCampaignDraft,
} from './ads-create-lead-campaign';
import { ADS_EXTRA_COLUMNS, extraColumnText } from './ads-extra-columns';
import { AdsLeadFormPages } from './ads-lead-forms';

describe('toMetaMinorUnits', () => {
  it('gives paise, or whole units for a currency without decimals', () => {
    expect(toMetaMinorUnits(300, 'INR')).toBe(30000);
    expect(toMetaMinorUnits(19.99, 'INR')).toBe(1999);
    expect(toMetaMinorUnits(1.1, 'USD')).toBe(110);
    expect(toMetaMinorUnits(3000, 'JPY')).toBe(3000);
    expect(fromMetaMinorUnits(toMetaMinorUnits(3000, 'jpy')!, 'JPY')).toBe(3000);
  });

  it('gives nothing for an amount that does not exist', () => {
    for (const amount of [0, -1, NaN, Infinity, 1.001, 0.001]) {
      expect(toMetaMinorUnits(amount, 'INR')).toBeNull();
    }
    expect(toMetaMinorUnits(3000.5, 'JPY')).toBeNull();
  });
});

describe('question before a budget change', () => {
  it('says what it costs', () => {
    expect(budgetChangeText(300, 360, 'INR').lines).toEqual([
      'Now ₹300 a day. New ₹360 a day.',
      'That is up to ₹1,800 more over 30 days.',
      'This changes real spend in Meta.',
    ]);
    expect(budgetChangeText(300, 400, 'INR').lines).toContain(
      'Above 20%: Meta may start learning again.'
    );
    expect(budgetChangeText(300, 270, 'INR').lines[1]).toContain('₹900 less');
  });

  it('gives no lines, and so no button, for an amount that cannot be saved', () => {
    for (const next of [null, 0, 300, 601, 300.001]) {
      expect(budgetChangeText(300, next, 'INR').lines).toEqual([]);
    }
    expect(budgetChangeText(300, 601, 'INR').problem).toContain('₹600');
  });
});

describe('question before pause and turn on', () => {
  it('warns that turning on spends', () => {
    const ask = { type: 'status', kind: 'adset', ids: ['1', '2'], names: ['a', 'b'] } as const;
    expect(
      statusChangeText({ ...ask, ids: [...ask.ids], names: [...ask.names], status: 'ACTIVE' })
    ).toEqual({
      title: 'Turn on 2 ad sets?',
      line: 'This starts spending again.',
      button: 'Turn on',
    });
  });

  it('does not hide what failed', () => {
    const result = { updated: ['1'], failed: [{ id: '2', error: 'No' }] };
    expect(statusResultText('PAUSED', result)).toBe('Paused 1 item. 1 item not changed: No');
  });
});

describe('change log', () => {
  const item = (over: Partial<AdsChangeLogItem>): AdsChangeLogItem => ({
    id: '1',
    action: 'budget',
    level: 'campaign',
    entityId: '10',
    entityName: 'Diwali',
    before: { dailyBudget: 300 },
    after: { dailyBudget: 360 },
    created: [],
    result: 'ok',
    error: null,
    createdAt: '2026-12-26T06:30:00.000Z',
    userName: 'Asha',
    ...over,
  });

  it('shows before and after, and what is left in Meta', () => {
    expect(changeText(item({}), 'INR')).toBe('₹300 to ₹360 a day');
    expect(changeText(item({ before: {} }), 'INR')).toBe('₹360 a day');
    expect(
      changeText(
        item({ action: 'status', before: { status: 'PAUSED' }, after: { status: 'ACTIVE' } }),
        'INR'
      )
    ).toBe('Paused to On');
    const html = renderToStaticMarkup(
      createElement(AdsChangeTable, {
        currency: 'INR',
        changes: [
          item({
            result: 'partial',
            error: 'Left',
            created: [{ level: 'campaign', id: 'c1' }],
            userName: null,
          }),
          item({ id: '2', result: 'unsure', error: 'Not finished' }),
        ],
      })
    );
    expect(html).toContain('Partly done');
    expect(html).toContain('Check in Meta');
    expect(html).toContain('Campaign c1');
    expect(html).toContain('Support');
  });
});

describe('new lead campaign', () => {
  const draft: LeadCampaignDraft = {
    ...EMPTY_LEAD_CAMPAIGN,
    pageId: '1',
    formId: '2',
    name: 'Leads',
    budget: '300',
    message: 'Text',
    headline: 'Head',
    picture: { id: 'm', name: 'a.jpg', url: '/a.jpg' },
    notSpecialCategory: true,
  };

  it('names the first thing that is missing', () => {
    expect(leadCampaignProblem(EMPTY_LEAD_CAMPAIGN, 'INR')).toBe('Choose a Facebook Page.');
    expect(leadCampaignProblem({ ...draft, budget: '0' }, 'INR')).toContain('above 0');
    expect(leadCampaignProblem({ ...draft, ageMin: 40, ageMax: 30 }, 'INR')).toContain('age');
    expect(leadCampaignProblem(draft, 'INR')).toBeNull();
    expect(EMPTY_LEAD_CAMPAIGN.notSpecialCategory).toBe(false);
    expect(leadCampaignProblem({ ...draft, notSpecialCategory: false }, 'INR')).toBe(
      'Confirm what the ad is not about.'
    );
  });

  it('says in the summary that nothing is spent yet', () => {
    const html = renderToStaticMarkup(
      createElement(LeadCampaignSummary, {
        draft,
        pageName: 'Page',
        formName: 'Form',
        currency: 'INR',
      })
    );
    expect(html).toContain(
      'Nothing is spent until the campaign, the ad set and the ad are all turned on.'
    );
    expect(html).toContain('₹300, up to ₹9,000 over 30 days once it is on');
    expect(html).toContain('India');
  });
});

describe('lead forms and extra columns', () => {
  it('shows a dash for what Meta did not send', () => {
    const forms = [
      { id: 'f', name: 'Form', status: 'ACTIVE', leadsCount: null, createdTime: null },
    ];
    const html = renderToStaticMarkup(
      createElement(AdsLeadFormPages, {
        pages: [{ pageId: '1', pageName: 'Page', forms, error: null }],
      })
    );
    expect(html).toContain('Active');
    expect(html).toContain('—');
    for (const column of ADS_EXTRA_COLUMNS) expect(extraColumnText(column, null, 'INR')).toBe('—');
  });
});
