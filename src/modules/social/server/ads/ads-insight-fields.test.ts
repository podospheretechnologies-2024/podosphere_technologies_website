import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('bullmq', () => ({ Worker: vi.fn(), Queue: vi.fn() }));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (value: string) => value, encrypt: vi.fn() }));
vi.mock('@/shared/lib/redis', () => ({ redis: { get: vi.fn(), set: vi.fn(), incr: vi.fn() } }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v1' }) }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    adAccount: { findFirst: vi.fn(), updateMany: vi.fn() },
    socialIntegration: { findMany: vi.fn() },
  },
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
import { toExtraMetrics } from './ads-extra-metrics';
import { adsLeadForms } from './ads-lead-forms.service';
import { adsService } from './ads.service';

type Mock = ReturnType<typeof vi.fn>;
const mock = (fn: unknown) => fn as Mock;
const scope = { organizationId: 'org-1', customerIds: 'all' as const };
const date = { datePreset: 'last_7d' } as never;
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

beforeEach(() => {
  vi.clearAllMocks();
  mock(prisma.adAccount.findFirst).mockResolvedValue({
    organizationId: 'org-1',
    customerId: 'client-a',
    externalId: 'act_1',
    currency: 'INR',
    accessTokenEncrypted: 'token',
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

  it('asks rankings for single ads only', async () => {
    await adsService.report(scope, 'act_1', date, 'campaign', 'none', false);
    await adsService.report(scope, 'act_1', date, 'ad', 'none', false);
    expect(asked().map((params) => params.fields.includes('quality_ranking'))).toEqual([
      false,
      true,
    ]);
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
      adsService.report(scope, 'act_1', date, 'campaign', 'none', false)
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
  it('reads only Pages of the client of the ad account, and one that fails hides no other', async () => {
    mock(prisma.socialIntegration.findMany).mockResolvedValue([
      { internalId: '1', name: 'One', accessToken: 't1' },
      { internalId: '2', name: 'Two', accessToken: 't2' },
    ]);
    mock(graphGetAll).mockImplementation(async (_config, path: string) => {
      if (path.startsWith('1/')) throw new GraphApiError('no t1', 400, 200);
      return [{ id: 'f', name: 'Form', status: 'ACTIVE', leads_count: 3 }];
    });
    const pages = await adsLeadForms(scope, 'act_1');
    expect(mock(prisma.socialIntegration.findMany).mock.calls[0][0].where).toMatchObject({
      organizationId: 'org-1',
      customerId: 'client-a',
      providerIdentifier: 'facebook',
      deletedAt: null,
    });
    expect(pages[0]).toMatchObject({ forms: [], error: expect.not.stringContaining('t1') });
    expect(pages[1]).toMatchObject({ error: null, forms: [{ id: 'f', leadsCount: 3 }] });
    expect(JSON.stringify(pages)).not.toMatch(/accessToken|"t2"/);
  });

  it('gives nothing for an ad account outside the scope', async () => {
    mock(prisma.adAccount.findFirst).mockResolvedValue(null);
    await expect(adsLeadForms(scope, 'act_1')).rejects.toMatchObject({ status: 404 });
    expect(graphGetAll).not.toHaveBeenCalled();
  });
});
