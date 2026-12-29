import { describe, expect, it } from 'vitest';
import { changeText, reportAsText } from '../../lib/period-report-text';
import type { PeriodReport } from '../../types/period-report';
import {
  buildPeriodReport,
  cutText,
  lastFinished,
  monthRanges,
  reportRange,
  shortCaption,
  type CampaignNumbers,
  type PeriodNumbers,
  type ReportInput,
} from './period-report';

const numbers = (over: Partial<PeriodNumbers> = {}): PeriodNumbers => ({
  sales: null,
  orders: null,
  sessions: null,
  spend: null,
  adPurchases: null,
  adRevenue: null,
  leads: null,
  ...over,
});
const campaign = (over: Partial<CampaignNumbers>): CampaignNumbers => ({
  id: 'c1',
  name: 'Campaign',
  objective: 'OUTCOME_SALES',
  spend: 0,
  purchases: 0,
  revenue: 0,
  leads: 0,
  ...over,
});
const input = (over: Partial<ReportInput>): ReportInput => ({
  kind: 'daily',
  from: '2026-11-15',
  to: '2026-11-15',
  currency: 'INR',
  sameCurrency: true,
  adCurrency: 'INR',
  hasStore: true,
  hasAds: true,
  hasMetaAds: true,
  hasGoogleAds: false,
  visitsStillCounting: false,
  periods: [
    numbers({
      sales: 9000,
      orders: 6,
      sessions: 300,
      spend: 1500,
      adPurchases: 4,
      adRevenue: 6000,
    }),
    numbers({ sales: 4000, orders: 4, sessions: 350, spend: 1000 }),
    numbers({ sales: 0, orders: 0, sessions: 200, spend: 0 }),
  ],
  month: null,
  days: null,
  campaigns: { now: [], before: [] },
  posts: [],
  planned: [],
  improved: [],
  pendingAds: 0,
  waitingForClient: 0,
  emptyStock: [],
  teamNotes: [],
  ...over,
});
const row = (report: ReturnType<typeof buildPeriodReport>, label: string) =>
  report.facts.table.rows.find((r) => r.label === label)?.values;

describe('daily report', () => {
  it('compares the day with the day before and the same weekday a week earlier', () => {
    const report = buildPeriodReport(input({}));
    expect(report.facts.table.columns).toEqual(['Sun 15', 'Sat 14', 'Sun 8']);
    expect(report.headline).toBe('Sales were ₹9,000 from 6 orders. Saturday had 4.');
    expect(row(report, 'Average order')).toEqual([1500, 1000, null]);
    expect(row(report, 'Sales per ₹1 of ads')).toEqual([6, 4, null]);
  });

  it('leaves a number out instead of showing zero when its source is missing', () => {
    const report = buildPeriodReport(
      input({ periods: [numbers({ spend: 1500 }), numbers({ sales: 4000, orders: 4 })] })
    );
    expect(report.facts.table.rows.map((r) => r.label)).toEqual(['Ad spend']);
    expect(report.headline).toBe('What happened on Sunday.');
  });

  it('keeps a real zero', () => {
    const report = buildPeriodReport(
      input({ periods: [numbers({ sales: 0, orders: 0 }), numbers({ sales: 1, orders: 1 })] })
    );
    expect(report.headline).toBe('No orders came in on Sunday. Saturday had 1.');
    expect(row(report, 'Sales')?.[0]).toBe(0);
  });

  it('names no cost at all when the client may not see ad spend', () => {
    const { facts, lines } = buildPeriodReport(
      input({
        periods: [
          numbers({ sales: 9000, orders: 6, adPurchases: 4, adRevenue: 6000 }),
          numbers({ sales: 4000, orders: 4 }),
        ],
      })
    );
    expect(facts.table.rows.map((r) => r.label)).toEqual(['Sales', 'Orders', 'Average order']);
    expect(facts.source).toBe('Sales and orders: Shopify, without cancelled orders.');
    expect(lines.ads).toEqual(['Meta counts 4 purchases worth ₹6,000 from the ads.']);
  });

  it('never divides sales by spend in another currency', () => {
    const report = buildPeriodReport(input({ sameCurrency: false, adCurrency: 'USD' }));
    const labels = report.facts.table.rows.map((r) => r.label);
    expect(labels).toEqual(['Sales', 'Orders', 'Average order', 'Store visits']);
  });

  it('names what each campaign brought and which brought nothing', () => {
    const { lines } = buildPeriodReport(
      input({
        campaigns: {
          now: [
            campaign({ id: 'a', name: 'Shoes', spend: 500, purchases: 4, revenue: 6000 }),
            campaign({ id: 'b', name: 'Bags', spend: 900 }),
            campaign({ id: 'c', name: 'Boost', spend: 100, objective: 'LINK_CLICKS' }),
          ],
          before: [],
        },
      })
    );
    expect(lines.ads).toEqual([
      'Meta counts 4 purchases worth ₹6,000 from the ads, at ₹375 each.',
      'Shoes: ₹500 spent, 4 purchases worth ₹6,000.',
      'No purchase on Sunday from Bags: ₹900 spent.',
    ]);
  });

  it('writes leads for a client without a store', () => {
    const report = buildPeriodReport(
      input({
        hasStore: false,
        periods: [
          numbers({ leads: 1, spend: 300, sessions: 12 }),
          numbers({ leads: 0, spend: 200, sessions: 9 }),
          numbers({ leads: 0, spend: 0, sessions: 3 }),
        ],
      })
    );
    expect(report.headline).toBe('1 lead came in on Sunday at ₹300 each. Saturday had 0.');
    expect(row(report, 'Cost per lead')).toEqual([300, null, null]);
    expect(report.facts.source).toBe('Leads and ad spend: Meta. Visits: Google Analytics.');
  });

  it('shows one line for a post that went to Instagram and Facebook', () => {
    const post = { day: '2026-11-15', text: 'New in store\n#sale', comments: 1 };
    const { lines, teamNotes } = buildPeriodReport(
      input({
        posts: [
          { ...post, provider: 'facebook', likes: 0 },
          { ...post, provider: 'instagram', likes: 9 },
        ],
      })
    );
    expect(lines.posts).toEqual(['"New in store" on Instagram: 9 likes and 1 comment so far.']);
    expect(teamNotes).not.toContain('No post went out on Sunday.');
  });
});

describe('weekly report', () => {
  const week = (over: Partial<ReportInput>) =>
    input({
      kind: 'weekly',
      from: '2026-11-09',
      to: '2026-11-15',
      periods: [
        numbers({ sales: 30000, orders: 20, spend: 5000, adPurchases: 12, adRevenue: 20000 }),
        numbers({ sales: 20000, orders: 15, spend: 4000, adPurchases: 9, adRevenue: 15000 }),
      ],
      ...over,
    });

  it('says what worked and what did not, each with its number', () => {
    const { headline, lines, teamNotes } = buildPeriodReport(
      week({
        campaigns: {
          now: [
            campaign({ id: 'a', name: 'Shoes', spend: 2000, purchases: 9, revenue: 16000 }),
            campaign({ id: 'b', name: 'Bags', spend: 2000, purchases: 3, revenue: 4000 }),
            campaign({ id: 'c', name: 'Belts', spend: 600 }),
            campaign({ id: 'd', name: 'Tiny', spend: 50 }),
            campaign({ id: 'e', name: 'Boost', spend: 350, objective: 'LINK_CLICKS' }),
          ],
          before: [
            campaign({ id: 'a', spend: 1000, purchases: 2, revenue: 3000 }),
            campaign({ id: 'b', spend: 1000, purchases: 5, revenue: 6000 }),
          ],
        },
      })
    );
    expect(headline).toBe('Sales were ₹30,000 this week, up 50% from ₹20,000.');
    expect(lines.worked).toEqual([
      'Shoes: 9 of the 12 purchases Meta counts, for ₹2,000. It brought back ₹8.00 for every ₹1 spent, up from ₹3.00 last week.',
    ]);
    expect(lines.notWorked).toEqual([
      'Belts: ₹600 spent, no purchase.',
      'Bags: it brought back ₹2.00 for every ₹1 spent, down from ₹6.00 last week.',
    ]);
    expect(teamNotes).toContain(
      'Campaigns for clicks or likes: Boost (₹350). Meta counts no purchase from it.'
    );
  });

  const sales = (now: CampaignNumbers[]) =>
    buildPeriodReport(week({ campaigns: { now, before: [] } })).lines;

  it('does not name a campaign that lost money as one that worked', () => {
    const { worked, notWorked } = sales([
      campaign({ id: 'a', name: 'Shoes', spend: 4000, purchases: 5, revenue: 2000 }),
      campaign({ id: 'b', name: 'Bags', spend: 900, purchases: 1, revenue: 500 }),
    ]);
    expect(worked).toEqual([]);
    expect(notWorked).toEqual([
      'Shoes: it brought back ₹0.50 for every ₹1 spent.',
      'Bags: it brought back ₹0.56 for every ₹1 spent.',
    ]);
  });

  it('names the biggest spender when no campaign brought anything', () => {
    const { worked, notWorked } = sales([
      campaign({ id: 'a', name: 'Small', spend: 900 }),
      campaign({ id: 'b', name: 'Big', spend: 4000 }),
    ]);
    expect(worked).toEqual([]);
    expect(notWorked).toEqual([
      'Big: ₹4,000 spent, no purchase.',
      'Small: ₹900 spent, no purchase.',
    ]);
  });

  it('does not count leads of Google as leads of a Meta campaign', () => {
    const form = { name: 'Form', objective: 'OUTCOME_LEADS', spend: 1000, leads: 10 };
    const { facts, lines } = buildPeriodReport(
      week({
        hasStore: false,
        hasGoogleAds: true,
        periods: [numbers({ leads: 14, spend: 1800 }), numbers({ leads: 9, spend: 900 })],
        campaigns: { now: [campaign(form)], before: [] },
      })
    );
    expect(lines.worked).toEqual(['Form: all 10 leads from Meta, at ₹100 each.']);
    expect(facts.source).toBe('Leads and ad spend: Meta and Google Ads.');
  });

  it('names only Google Ads for a client without Meta ads', () => {
    const { facts, lines } = buildPeriodReport(
      week({
        hasStore: false,
        hasMetaAds: false,
        hasGoogleAds: true,
        periods: [numbers({ leads: 4, spend: 800 }), numbers({ leads: 2, spend: 700 })],
      })
    );
    expect(facts.source).toBe('Leads and ad spend: Google Ads.');
    expect(lines.worked).toEqual([]);
  });

  it('asks the client only for what is really waiting', () => {
    expect(buildPeriodReport(week({})).lines.needs).toEqual([]);
    const { lines } = buildPeriodReport(
      week({
        pendingAds: 2,
        waitingForClient: 1,
        emptyStock: [{ name: 'Red shoe', quantity: -3 }],
      })
    );
    expect(lines.needs).toEqual([
      '2 new ads are waiting for your approval.',
      'Stock is zero or below on items that are selling: Red shoe (-3). Please check the stock.',
      '1 post is waiting for your approval.',
    ]);
  });

  it('compares a lead campaign with the average cost per lead', () => {
    const { lines } = buildPeriodReport(
      week({
        hasStore: false,
        periods: [numbers({ leads: 12, spend: 1800 }), numbers({ leads: 0, spend: 0 })],
        campaigns: {
          now: [
            campaign({ id: 'a', name: 'Form', objective: 'OUTCOME_LEADS', spend: 1000, leads: 10 }),
            campaign({ id: 'b', name: 'Video', objective: 'OUTCOME_LEADS', spend: 800, leads: 2 }),
          ],
          before: [],
        },
      })
    );
    expect(lines.worked).toEqual(['Form: 10 of the 12 leads, at ₹100 each.']);
    expect(lines.notWorked).toEqual(['Video: 2 leads at ₹400 each, against ₹150 on average.']);
  });

  it('drops a month row that has nothing to compare with', () => {
    const { facts } = buildPeriodReport(
      week({
        month: {
          ...monthRanges('2026-11-15'),
          now: numbers({ sales: 60000, orders: 40, sessions: 900 }),
          before: numbers({ sales: 50000, orders: 30 }),
        },
      })
    );
    expect(facts.month?.columns).toEqual(['1 Nov to 15 Nov', '1 Oct to 15 Oct']);
    expect(facts.month?.rows.map((r) => r.label)).toEqual(['Sales', 'Orders', 'Average order']);
  });
});

describe('dates and wording', () => {
  it('picks the last day and the last Monday to Sunday that are over', () => {
    expect(lastFinished('daily', '2026-12-01')).toEqual({ from: '2026-11-30', to: '2026-11-30' });
    // Monday, Sunday and a day in between.
    expect(lastFinished('weekly', '2026-11-16')).toEqual({ from: '2026-11-09', to: '2026-11-15' });
    expect(lastFinished('weekly', '2026-11-15')).toEqual({ from: '2026-11-02', to: '2026-11-08' });
    expect(reportRange('weekly', '2026-11-11')).toEqual({ from: '2026-11-09', to: '2026-11-15' });
  });

  it('compares the same days of the month before, also after a longer month', () => {
    expect(monthRanges('2027-03-31')).toEqual({
      nowFrom: '2027-03-01',
      beforeFrom: '2027-02-01',
      beforeTo: '2027-02-28',
    });
    expect(monthRanges('2027-01-03').beforeTo).toBe('2026-12-03');
  });

  it('shortens captions at a word and drops hashtags', () => {
    expect(shortCaption('#sale\n<p>Hello   there</p> #new')).toBe('Hello there');
    expect(shortCaption('one two three four', 12)).toBe('one two…');
    expect(shortCaption('')).toBe('');
  });

  it('never cuts an emoji in half, which could not be saved', () => {
    const isWhole = (text: string) => encodeURIComponent(text).length > 0;
    for (let max = 1; max < 12; max += 1) {
      expect(isWhole(cutText('ab😀😀😀😀', max))).toBe(true);
      expect(isWhole(shortCaption('😀😀😀😀😀😀😀😀', max))).toBe(true);
    }
    expect(cutText('ab😀', 3)).toBe('ab');
  });

  it('keeps every line within what an edited line may hold', () => {
    const long = 'x'.repeat(400);
    const { lines } = buildPeriodReport(
      input({
        kind: 'weekly',
        emptyStock: [1, 2, 3].map((n) => ({ name: `${n}${long}`, quantity: 0 })),
      })
    );
    expect(lines.needs[0]).toHaveLength(500);
  });

  it('keeps two posts without a caption apart, but not one post on two channels', () => {
    const post = (provider: string, likes: number) => ({
      provider,
      day: '2026-11-15',
      text: '',
      likes,
      comments: null,
    });
    const { lines } = buildPeriodReport(
      input({ posts: [post('instagram', 1), post('facebook', 2), post('instagram', 3)] })
    );
    expect(lines.posts).toEqual([
      '"Post without a caption" on Instagram: 1 like so far.',
      '"Post without a caption" on Instagram: 3 likes so far.',
    ]);
  });

  it('gives no change without a number before', () => {
    expect(changeText(5, 0)).toBeNull();
    expect(changeText(5, null)).toBeNull();
    expect(changeText(5, 10)).toBe('−50%');
  });

  it('never copies the notes of the team', () => {
    const built = buildPeriodReport(input({ teamNotes: ['Secret note'] }));
    const report: PeriodReport = {
      id: 'r',
      kind: 'daily',
      periodStart: '2026-11-15',
      periodEnd: '2026-11-15',
      status: 'approved',
      approvedBy: null,
      approvedAt: null,
      madeAt: '2026-11-16T05:00:00.000Z',
      version: '2026-11-16T05:00:00.000Z',
      ...built,
    };
    const text = reportAsText(report, 'Client A');
    expect(text).toContain('Client A: daily report, Sunday, 15 Nov 2026');
    expect(text).toContain('Sales: ₹9,000 (Sat 14: ₹4,000, Sun 8: ₹0)');
    expect(text).not.toContain('Secret note');
  });
});
