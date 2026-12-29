import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/crypto', () => ({
  decrypt: () => 'token',
  encrypt: (value: string) => value,
}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ GOOGLE_ADS_CLIENT_ID: 'id', GOOGLE_ADS_CLIENT_SECRET: 's' }),
}));
vi.mock('@/shared/server/org-time-zone', () => ({ orgTimeZone: async () => 'Asia/Kolkata' }));
const redis = vi.hoisted(() => ({
  incr: vi.fn(async () => 1),
  expire: vi.fn(async () => 1),
  get: vi.fn(async (): Promise<string | null> => null),
  set: vi.fn(async (): Promise<string | null> => 'OK'),
}));
vi.mock('@/shared/lib/redis', () => ({ redis }));
vi.mock('next/server', () => ({ after: vi.fn() }));
const saved = await vi.hoisted(async () =>
  (await import('../saved-answers/saved-answer.fake')).fakeSavedAnswers()
);
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { socialGoogleAdsAccount: { findFirst: vi.fn() }, socialSavedAnswer: saved.table },
}));

import { prisma } from '@/shared/lib/prisma';
import type { GoogleAdsReportView } from '../../types/google-ads';
import { changeSavedRows, googleAdsReport } from './google-ads-report.service';

const scope = { organizationId: 'org-1', customerIds: ['client-a'] };
const date = { mode: 'range' as const, since: '2026-12-01', until: '2026-12-07' };
const open = <V extends GoogleAdsReportView>(view: V, options = {}) =>
  googleAdsReport(scope, '1234567890', date, view, options);
/** As the first person who opens it. */
const read = <V extends GoogleAdsReportView>(view: V) => {
  saved.rows.length = 0;
  return open(view);
};

let queries: string[];
/** What Google answers, by a word of the query. */
let answers: Record<string, unknown[] | number>;
const findFirst = vi.mocked(prisma.socialGoogleAdsAccount.findFirst);

beforeEach(() => {
  vi.clearAllMocks();
  queries = [];
  answers = {};
  saved.rows.length = 0;
  findFirst.mockResolvedValue({
    id: 'acc',
    googleCustomerId: '1234567890',
    organizationId: 'org-1',
    loginCustomerId: null,
    connection: { accessToken: 'x', tokenExpiration: null },
  } as never);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const { query } = JSON.parse(String(init.body));
      queries.push(query);
      const answer = Object.entries(answers).find(([word]) => query.includes(word))?.[1] ?? [];
      return typeof answer === 'number'
        ? new Response('{}', { status: answer })
        : new Response(JSON.stringify([{ results: answer }]));
    })
  );
});

const metrics = (rupees: number, clicks: number, conversions: number) => ({
  costMicros: String(rupees * 1_000_000),
  impressions: '100',
  clicks: String(clicks),
  conversions,
});

describe('googleAdsReport', () => {
  it('asks only for the table that was opened, inside the chosen dates', async () => {
    for (const view of [
      'search_terms',
      'keywords',
      'devices',
      'places',
      'hours',
      'ages',
      'genders',
      'conversions',
    ] as const) {
      queries = [];
      await read(view);
      expect(queries).toHaveLength(view === 'search_terms' ? 2 : 1);
      for (const query of queries) {
        expect(query).toContain("segments.date BETWEEN '2026-12-01' AND '2026-12-07'");
      }
    }
  });

  it('gives nothing of an account outside the scope', async () => {
    findFirst.mockResolvedValue(null);
    await expect(read('leads')).rejects.toMatchObject({ status: 404 });
    expect(findFirst.mock.calls[0]![0]!.where).toMatchObject({
      googleCustomerId: '1234567890',
      organizationId: 'org-1',
      customerId: { in: ['client-a'] },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps searches without a keyword, and counts no spend twice', async () => {
    const searchTermView = { searchTerm: 'free sweets', status: 'NONE' };
    const matched = (adGroupId: string, text: string, rupees: number) => ({
      searchTermView,
      segments: { keyword: { info: { text, matchType: 'BROAD' } } },
      adGroup: { id: adGroupId },
      metrics: { costMicros: String(rupees * 1_000_000) },
    });
    const own = { searchTermView, campaign: { id: '10', name: 'Diwali' } };
    answers = {
      'segments.keyword': [matched('20', 'sweets', 30), matched('20', 'free', 20)],
      search_term_view: [
        { ...own, adGroup: { id: '20', name: 'Sweets' }, metrics: metrics(50, 4, 2) },
        { ...own, adGroup: { id: '21', name: 'Whole site' }, metrics: metrics(5, 1, 0) },
      ],
    };
    const { rows, note } = await read('search_terms');
    expect(rows).toEqual([
      {
        term: 'free sweets',
        status: 'NONE',
        keyword: 'sweets',
        matchType: 'BROAD',
        moreKeywords: 1,
        campaignId: '10',
        campaignName: 'Diwali',
        adGroupId: '20',
        adGroupName: 'Sweets',
        spend: 50,
        impressions: 100,
        clicks: 4,
        conversions: 2,
        costPerConversion: 25,
      },
      expect.objectContaining({
        adGroupName: 'Whole site',
        keyword: null,
        matchType: null,
        moreKeywords: 0,
        spend: 5,
      }),
    ]);
    expect(note).toBe('Search terms of Performance Max campaigns are not listed here.');
    expect(queries[0]).not.toContain('segments.keyword');

    answers['segments.keyword'] = 400;
    const refused = await read('search_terms');
    expect(refused.rows).toMatchObject([{ spend: 50, keyword: null }, { spend: 5 }]);
    expect(refused.note).toContain('did not give the keywords');
  });

  it('leaves the quality score empty when Google has none', async () => {
    answers = { keyword_view: [{ adGroupCriterion: { keyword: { text: 'a' } } }] };
    expect((await read('keywords')).rows[0].qualityScore).toBeNull();
  });

  it('adds up the rows of all campaigns', async () => {
    answers = {
      'segments.device': [
        { segments: { device: 'MOBILE' }, metrics: metrics(10, 1, 0) },
        { segments: { device: 'DESKTOP' }, metrics: metrics(5, 1, 1) },
        { segments: { device: 'MOBILE' }, metrics: metrics(20, 2, 3) },
      ],
      'segments.hour': [
        { segments: { hour: 13 }, metrics: metrics(9, 1, 0) },
        { segments: { hour: 0 }, metrics: metrics(1, 1, 0) },
      ],
      age_range_view: [
        { adGroupCriterion: { ageRange: { type: 'AGE_RANGE_25_34' } }, metrics: metrics(3, 1, 0) },
        { adGroupCriterion: { ageRange: { type: 'AGE_RANGE_65_UP' } }, metrics: metrics(2, 1, 0) },
        {
          adGroupCriterion: { ageRange: { type: 'AGE_RANGE_UNDETERMINED' } },
          metrics: metrics(1, 1, 0),
        },
      ],
    };
    expect((await read('devices')).rows).toMatchObject([
      { label: 'Phones', spend: 30, clicks: 3, conversions: 3, costPerConversion: 10 },
      { label: 'Computers', spend: 5, costPerConversion: 5 },
    ]);
    expect((await read('hours')).rows.map((row) => row.label)).toEqual(['00:00', '13:00']);
    expect((await read('ages')).rows.map((row) => row.label)).toEqual([
      '25 to 34',
      '65 and older',
      'Unknown',
    ]);
  });

  it('shows names of places, not their ids', async () => {
    const city = (id: string) => ({ geoTargetCity: `geoTargetConstants/${id}` });
    answers = {
      geographic_view: [
        { segments: city('1007751'), metrics: metrics(8, 1, 0) },
        { segments: city('1007751'), metrics: metrics(2, 1, 0) },
        { segments: {}, metrics: metrics(1, 1, 0) },
      ],
      'FROM geo_target_constant': [
        { geoTargetConstant: { id: '1007751', canonicalName: 'Jaipur,Rajasthan,India' } },
      ],
    };
    expect((await read('places')).rows).toMatchObject([
      { label: 'Jaipur, Rajasthan, India', spend: 10 },
      { label: 'City not known', spend: 1 },
    ]);
    expect(queries[1]).toContain('geo_target_constant.id IN (1007751)');
  });

  it('says when a city may be missing some of its rows', async () => {
    const row = { segments: {}, metrics: metrics(1, 1, 0) };
    answers = { geographic_view: Array(9_999).fill(row) };
    expect(await read('places')).toMatchObject({ rows: [{ spend: 9_999 }], note: null });
    answers = { geographic_view: Array(10_000).fill(row) };
    expect((await read('places')).note).toContain('too low');
  });

  it('keeps the campaign numbers when Google refuses the impression shares', async () => {
    const campaign = {
      id: '10',
      name: 'Diwali',
      status: 'ENABLED',
      biddingStrategyType: 'TARGET_CPA',
    };
    const value = { conversionsValue: 900, conversionsValuePerCost: 3 };
    answers = {
      search_impression_share: [
        { campaign: { id: '10' }, metrics: { searchImpressionShare: 0.42 } },
      ],
      'campaign.name': [{ campaign, metrics: { ...metrics(300, 10, 2), ...value } }],
    };
    expect(await read('campaigns')).toMatchObject({
      rows: [
        {
          name: 'Diwali',
          status: 'ACTIVE',
          bidStrategy: 'Target cpa',
          roas: 3,
          conversionValue: 900,
          sharedBudget: null,
          impressionShare: 0.42,
          lostToRank: null,
        },
      ],
      note: null,
    });
    answers.search_impression_share = 400;
    const refused = await read('campaigns');
    expect(refused.rows).toMatchObject([{ roas: 3, impressionShare: null }]);
    expect(refused.note).toContain('impression shares');
  });

  it('keeps calls, forms and purchases apart', async () => {
    const row = (name: string, conversions: number) => ({
      segments: { conversionActionName: name, conversionActionCategory: 'SUBMIT_LEAD_FORM' },
      metrics: { conversions, conversionsValue: 10 },
    });
    answers = { conversion_action_name: [row('Form', 2), row('Call', 1), row('Form', 3)] };
    expect((await read('conversions')).rows).toEqual([
      { action: 'Form', category: 'Submit lead form', conversions: 5, value: 20 },
      { action: 'Call', category: 'Submit lead form', conversions: 1, value: 10 },
    ]);
  });

  it('lists open suggestions with what Google expects', async () => {
    answers = {
      'FROM recommendation': [
        {
          recommendation: {
            type: 'CAMPAIGN_BUDGET',
            campaigns: ['customers/1/campaigns/10'],
            campaign: 'customers/1/campaigns/10',
            impact: {
              baseMetrics: { clicks: 10, costMicros: '100000000' },
              potentialMetrics: { clicks: 15, costMicros: '180000000', conversions: 1 },
            },
          },
        },
        { recommendation: { type: 'KEYWORD' } },
        { recommendation: { type: 'TEXT_AD', dismissed: true } },
      ],
    };
    expect((await read('recommendations')).rows).toEqual([
      {
        type: 'Campaign budget',
        campaignIds: ['10'],
        effect: { clicks: 5, spend: 80, conversions: 1 },
      },
      { type: 'Keyword', campaignIds: [], effect: null },
    ]);
  });

  it('gives form answers with their questions', async () => {
    answers = {
      lead_form_submission_data: [
        {
          campaign: { name: 'Diwali' },
          leadFormSubmissionData: {
            id: 'l1',
            submissionDateTime: '2026-12-05 10:00:00+05:30',
            leadFormSubmissionFields: [{ fieldType: 'FULL_NAME', fieldValue: 'Test Person' }],
            customLeadFormSubmissionFields: [{ questionText: 'Which size?', fieldValue: 'M' }],
          },
        },
      ],
    };
    expect((await read('leads')).rows).toEqual([
      {
        id: 'l1',
        submittedAt: '2026-12-05 10:00:00+05:30',
        campaignName: 'Diwali',
        answers: [
          { question: 'Full name', answer: 'Test Person' },
          { question: 'Which size?', answer: 'M' },
        ],
      },
    ]);
  });
});

describe('saved tables', () => {
  const term = (status: string) => ({
    searchTermView: { searchTerm: 'free sweets', status },
    campaign: { id: '10', name: 'Diwali' },
    adGroup: { id: '20', name: 'Sweets' },
    metrics: metrics(50, 4, 2),
  });

  it('asks once a day, however often a table is opened', async () => {
    answers = { search_term_view: [term('NONE')] };
    const first = await open('search_terms');
    expect(queries).toHaveLength(2);
    expect(await open('search_terms')).toEqual(first);
    expect(queries).toHaveLength(2);

    saved.rows[0].readAt = saved.rows[0].attemptAt = new Date(Date.now() - 25 * 3_600_000);
    const later = vi.fn();
    expect(await open('search_terms', { later })).toMatchObject({ refreshing: true });
    expect(queries).toHaveLength(2);
    await later.mock.calls[0][0]();
    expect(queries).toHaveLength(4);
    // Refresh, right after that read.
    expect((await open('search_terms', { fresh: true })).notice).toContain('can be asked again');
    expect(queries).toHaveLength(4);
  });

  it('reads the form answers every time, and keeps nothing of them', async () => {
    const log = (['log', 'warn', 'error'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {})
    );
    answers = {
      lead_form_submission_data: [
        {
          leadFormSubmissionData: {
            id: 'l1',
            leadFormSubmissionFields: [{ fieldType: 'EMAIL', fieldValue: 'test@example.com' }],
          },
        },
      ],
    };
    expect((await open('leads')).rows[0].answers[0].answer).toBe('test@example.com');
    await open('leads');
    expect(queries).toHaveLength(2);
    expect(saved.rows).toEqual([]);
    for (const spy of log) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('asks for the form answers again at most once a minute, and not after a limit', async () => {
    await open('leads', { fresh: true });
    expect(redis.set).toHaveBeenLastCalledWith('gads:leads:acc', '1', 'EX', 60, 'NX');
    redis.set.mockResolvedValueOnce(null);
    await expect(open('leads', { fresh: true })).rejects.toMatchObject({
      status: 429,
      message: 'Google was asked for them just now. Try again in a minute.',
    });
    expect(queries).toHaveLength(1);
    // Nothing is saved, so whoever opens the tab still gets them.
    redis.set.mockResolvedValueOnce(null);
    await open('leads');
    expect(queries).toHaveLength(2);

    redis.get.mockResolvedValueOnce(new Date(Date.now() + 60_000).toISOString());
    await expect(open('leads')).rejects.toMatchObject({ status: 429 });
    expect(queries).toHaveLength(2);
    // Without Redis there is no limit here.
    redis.set.mockRejectedValueOnce(new Error('down'));
    await open('leads', { fresh: true });
    expect(queries).toHaveLength(3);
  });

  it('has other rows for "last 7 days" after midnight, and the same ones for the same dates', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T18:00:00.000Z') });
    const week = () =>
      googleAdsReport(scope, '1234567890', { mode: 'preset', datePreset: 'last_7d' }, 'keywords');
    await week();
    await open('keywords');
    expect(queries).toHaveLength(1);
    // Midnight in India.
    vi.setSystemTime(new Date('2026-12-07T19:00:00.000Z'));
    await week();
    expect(queries[1]).toContain("BETWEEN '2026-12-02' AND '2026-12-08'");
    vi.useRealTimers();
  });

  it('has one answer of the suggestions for all dates', async () => {
    await open('recommendations');
    await googleAdsReport(
      scope,
      '1234567890',
      { mode: 'preset', datePreset: 'last_7d' },
      'recommendations'
    );
    expect(queries).toHaveLength(1);
    expect(saved.rows.map((row) => row.key)).toEqual(['recommendations:']);
  });

  it('does not save half a table for a day when a limit stopped the other half', async () => {
    answers = { 'segments.keyword': 429, search_term_view: [term('NONE')] };
    await expect(open('search_terms')).rejects.toMatchObject({ status: 429 });
    expect(saved.rows[0]).toMatchObject({ payload: null });
  });

  it('puts a change that was made here into every saved range', async () => {
    answers = { search_term_view: [term('NONE')] };
    await open('search_terms');
    await changeSavedRows('acc', 'search_terms', (row) => ({ ...row, status: 'EXCLUDED' }));
    expect((await open('search_terms')).rows[0]).toMatchObject({ status: 'EXCLUDED', spend: 50 });
    await changeSavedRows('other', 'search_terms', (row) => ({ ...row, status: 'NONE' }));
    expect((await open('search_terms')).rows[0].status).toBe('EXCLUDED');
    expect(queries).toHaveLength(2);
  });
});
