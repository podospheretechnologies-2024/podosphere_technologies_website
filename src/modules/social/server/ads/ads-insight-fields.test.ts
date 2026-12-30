import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./ads.queue', () => ({ queueRangeRead: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (value: string) => value, encrypt: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v1' }) }));
vi.mock('@/shared/lib/prisma', async () => ({
  prisma: (await import('./ads-db.fixture')).fakeAdsDb(),
}));
vi.mock('./ads-range', () => ({
  adsRange: async () => ({ since: '2026-12-01', until: '2026-12-07' }),
}));
vi.mock('../integrations/providers/meta/graph-client', async (original) => ({
  ...(await original<typeof import('../integrations/providers/meta/graph-client')>()),
  graphGet: vi.fn(),
  graphGetAll: vi.fn(),
}));

import { prisma } from '@/shared/lib/prisma';
import { GraphApiError, graphGet, graphGetAll } from '../integrations/providers/meta/graph-client';
import { clearDb, type FakeAdsDb } from './ads-db.fixture';
import { toExtraMetrics } from './ads-extra-metrics';
import { adsLeadForms } from './ads-lead-forms.service';
import { adsService } from './ads.service';

const db = prisma as unknown as FakeAdsDb;
type Mock = ReturnType<typeof vi.fn>;
const mock = (fn: unknown) => fn as Mock;
const scope = { organizationId: 'org-1', customerIds: 'all' as const };
const date = { mode: 'range', since: '2026-12-01', until: '2026-12-07' } as const;
const row = (over = {}) => ({
  campaign_id: '10',
  campaign_name: 'Diwali',
  spend: '100',
  impressions: '1000',
  clicks: '10',
  ...over,
});
const asked = () =>
  mock(graphGet).mock.calls.map(([, , , params]) => params as Record<string, string>);

beforeEach(async () => {
  vi.clearAllMocks();
  clearDb(db);
  await db.adAccount.create({
    data: {
      id: 'acc',
      organizationId: 'org-1',
      customerId: 'client-a',
      externalId: 'act_1',
      accessTokenEncrypted: 'token',
    },
  });
  mock(graphGet).mockResolvedValue({ data: [row()] });
});

describe('ads report', () => {
  it('asks no reach, frequency or video by hour, and shows no reach', async () => {
    const hour = '14:00:00 - 14:59:59';
    mock(graphGet).mockResolvedValue({
      data: [row({ reach: '0', hourly_stats_aggregated_by_advertiser_time_zone: hour })],
    });
    const report = await adsService.report(scope, 'act_1', date, 'campaign', 'hour', false);
    expect(asked()[0].breakdowns).toBe('hourly_stats_aggregated_by_advertiser_time_zone');
    expect(asked()[0].fields).not.toMatch(/reach|frequency|video_/);
    expect(report.rows[0]).toMatchObject({ reach: null, hour: '14:00 to 14:59' });
  });

  it('still gives the numbers of today when Meta refuses a new field', async () => {
    mock(graphGet).mockImplementation(async (_config, _path, _token, params) => {
      if (params.fields.includes('purchase_roas')) {
        throw new GraphApiError('nonexisting field', 400, 100);
      }
      return { data: [row({ reach: '500' })] };
    });
    const report = await adsService.report(scope, 'act_1', date, 'campaign', 'region', false);
    expect(asked()[1].fields).toBe(
      'campaign_id,campaign_name,spend,impressions,reach,clicks,ctr,cpc,actions'
    );
    expect(report.rows[0]).toMatchObject({ spend: 100, reach: 500 });
    expect(report.rows[0].extra).toMatchObject({ roas: null, purchaseValue: null });
  });

  it('does not ask again after a rate limit', async () => {
    mock(graphGet).mockRejectedValue(new GraphApiError('too many', 400, 17));
    await expect(
      adsService.report(scope, 'act_1', date, 'campaign', 'age', false)
    ).rejects.toMatchObject({ status: 429 });
    expect(graphGet).toHaveBeenCalledTimes(1);
  });
});

describe('extra columns', () => {
  it('reads the goal, sales and video numbers, and keeps what Meta did not send as null', () => {
    expect(
      toExtraMetrics({
        results: [{ indicator: 'actions:lead', values: [{ value: '4' }] }],
        cost_per_result: [{ indicator: 'actions:lead', values: [{ value: '25.5' }] }],
        actions: [{ action_type: 'omni_purchase', value: '2' }],
        action_values: [{ action_type: 'omni_purchase', value: '999.5' }],
        purchase_roas: [{ action_type: 'omni_purchase', value: '3.2' }],
        video_p25_watched_actions: [{ action_type: 'video_view', value: '40' }],
        quality_ranking: 'BELOW_AVERAGE_35',
        engagement_rate_ranking: 'UNKNOWN',
      })
    ).toMatchObject({
      goalResults: 4,
      goalLabel: 'Leads',
      costPerGoalResult: 25.5,
      purchases: 2,
      purchaseValue: 999.5,
      roas: 3.2,
      video25: 40,
      video50: null,
      qualityRanking: 'Below average (lowest 35%)',
      engagementRanking: null,
    });
    expect(toExtraMetrics({ results: 'odd', cost_per_result: [] })).toMatchObject({
      goalResults: null,
      costPerGoalResult: null,
    });
  });
});

describe('lead forms', () => {
  const page = (internalId: string, over: Record<string, unknown> = {}) =>
    db.socialIntegration.create({
      data: {
        organizationId: 'org-1',
        customerId: 'client-a',
        internalId,
        name: `Page ${internalId}`,
        accessToken: `t${internalId}`,
        ...over,
      },
    });
  const later = vi.fn();
  const forms = () => adsLeadForms(scope, 'act_1', { later });

  it('reads only Pages of the client of the ad account, and one that fails hides no other', async () => {
    await page('1');
    await page('2');
    await page('3', { customerId: 'client-b' });
    await page('4', { deletedAt: new Date() });
    mock(graphGetAll).mockImplementation(async (_config, path: string) => {
      if (path.startsWith('1/')) throw new GraphApiError('no t1', 400, 200);
      return [{ id: 'f', name: 'Form', status: 'ACTIVE', leads_count: 3 }];
    });
    const { pages } = await forms();
    expect(pages.map(({ pageId }) => pageId)).toEqual(['1', '2']);
    expect(pages[0]).toMatchObject({ forms: [], error: expect.not.stringContaining('t1') });
    expect(pages[1]).toMatchObject({ error: null, forms: [{ id: 'f', leadsCount: 3 }] });
    expect(JSON.stringify([pages, db.socialSavedAnswer.rows])).not.toMatch(/accessToken|"t\d"/);
    expect(graphGetAll).toHaveBeenCalledTimes(2);
  });

  it('are saved, never show a Page that moved to another client, and keep what is known', async () => {
    await page('1');
    await page('2');
    mock(graphGetAll).mockResolvedValue([{ id: 'f', name: 'Form', status: 'ACTIVE' }]);
    await forms();
    await forms();
    expect(graphGetAll).toHaveBeenCalledTimes(2);
    db.socialIntegration.rows[0].customerId = 'client-b';
    expect((await forms()).pages.map(({ pageId }) => pageId)).toEqual(['2']);
    db.socialSavedAnswer.rows[0].attemptAt = new Date(0);
    mock(graphGetAll).mockRejectedValue(new GraphApiError('busy', 400, 4));
    const { pages } = await adsLeadForms(scope, 'act_1', { later, fresh: true });
    expect(pages).toMatchObject([{ forms: [{ id: 'f' }], error: expect.any(String) }]);
  });

  it('gives nothing for an ad account outside the scope', async () => {
    const other = { organizationId: 'org-1', customerIds: ['client-b'] };
    await expect(adsLeadForms(other, 'act_1')).rejects.toMatchObject({ status: 404 });
    expect(graphGetAll).not.toHaveBeenCalled();
  });
});
