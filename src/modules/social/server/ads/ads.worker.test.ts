import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('bullmq', () => ({ Worker: vi.fn(), Queue: vi.fn() }));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'token' }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v1', META_APP_SECRET: 's' }) }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    adAccount: { findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
    adEntity: { upsert: vi.fn() },
    adInsightDaily: { upsert: vi.fn() },
    socialSyncState: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}));
vi.mock('../integrations/providers/meta/graph-client', async (original) => ({
  ...(await original<typeof import('../integrations/providers/meta/graph-client')>()),
  graphGetAll: vi.fn(),
}));

import { prisma } from '@/shared/lib/prisma';
import { GraphApiError, graphGetAll } from '../integrations/providers/meta/graph-client';
import { insightsLookback, syncInsights, syncStructure } from './ads.worker';

type Mock = ReturnType<typeof vi.fn>;
const graph = graphGetAll as unknown as Mock;
const upsert = prisma.adEntity.upsert as unknown as Mock;

const AD_SET = { id: 's1', name: 'Set', effective_status: 'ACTIVE', campaign_id: 'c1' };

function meta(adSets: (fields: string) => unknown) {
  graph.mockImplementation(async (_config: unknown, path: string, _token: string, params: { fields: string }) => {
    if (path.endsWith('/campaigns')) return [{ id: 'c1', name: 'Camp', effective_status: 'ACTIVE' }];
    if (path.endsWith('/adsets')) return adSets(params.fields);
    return [{ id: 'ad1', adset_id: 's1' }];
  });
}
const saved = (id: string) => upsert.mock.calls.map(([a]) => a).find((a) => a.create.externalId === id);

describe('ads structure sync: learning state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (prisma.adAccount.findMany as unknown as Mock).mockResolvedValue([
      { id: 'acc', externalId: 'act_1', accessTokenEncrypted: 'x', refreshNeeded: false },
    ]);
  });

  it('stores the learning state of an ad set only', async () => {
    meta(() => [{ ...AD_SET, learning_stage_info: { status: 'LEARNING', last_sig_edit_ts: 1766534400, conversions: 3 } }]);
    await syncStructure();
    expect(saved('s1').update).toMatchObject({ learningStatus: 'LEARNING', learningSince: new Date(1766534400_000) });
    expect(saved('c1').update).not.toHaveProperty('learningStatus');
  });

  it('keeps going when the field is missing or odd, and clears an old state', async () => {
    meta(() => [AD_SET, { ...AD_SET, id: 's2', learning_stage_info: 'soon' }, { ...AD_SET, id: 's3', learning_stage_info: { status: 'NEW' } }]);
    await syncStructure();
    for (const id of ['s1', 's2', 's3']) expect(saved(id).update).toMatchObject({ learningStatus: null, learningSince: null });
    expect(saved('ad1')).toBeTruthy();
  });

  it('asks again without the field when Meta refuses it', async () => {
    const refused = Object.create(GraphApiError.prototype, {
      message: { value: 'nonexisting field (learning_stage_info)' },
      code: { value: 100 },
    });
    meta((fields) => {
      if (fields.includes('learning_stage_info')) throw refused;
      return [AD_SET];
    });
    await syncStructure();
    expect(saved('s1').update).toMatchObject({ status: 'ACTIVE', learningStatus: null });
    expect(saved('ad1')).toBeTruthy();
  });

  it('keeps the stored state when the call fails for a passing reason', async () => {
    meta((fields) => {
      if (fields.includes('learning_stage_info')) throw new GraphApiError('Please reduce the amount of data', 500, 1);
      return [AD_SET];
    });
    await syncStructure();
    expect(saved('s1').update).toMatchObject({ status: 'ACTIVE' });
    expect(saved('s1').update).not.toHaveProperty('learningStatus');
    expect(saved('ad1')).toBeTruthy();
  });

  it('drops an edit time the database could not store', async () => {
    meta(() => [{ ...AD_SET, learning_stage_info: { status: 'SUCCESS', last_sig_edit_ts: 1766534400_000 } }]);
    await syncStructure();
    expect(saved('s1').update).toMatchObject({ learningStatus: 'SUCCESS', learningSince: null });
  });

  it('goes on with the other accounts when one is over its own limit, and stops for the app limit', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const account = { accessTokenEncrypted: 'x', refreshNeeded: false };
    (prisma.adAccount.findMany as unknown as Mock).mockResolvedValue([
      { ...account, id: 'a', externalId: 'act_1' },
      { ...account, id: 'b', externalId: 'act_2' },
    ]);
    let code = 80004;
    graph.mockImplementation(async (_config: unknown, path: string) => {
      if (path.startsWith('act_1')) throw new GraphApiError('too many calls', 400, code);
      return path.endsWith('/campaigns') ? [{ id: 'c2', name: 'Camp', effective_status: 'ACTIVE' }] : [];
    });
    await syncStructure();
    expect(saved('c2')).toBeTruthy();
    code = 4;
    await expect(syncStructure()).rejects.toMatchObject({ code: 4 });
  });
});

describe('ads numbers: how far back a read goes', () => {
  const now = new Date('2026-12-27T06:00:00.000Z');
  const full = new Date('2026-10-01T00:00:00.000Z');
  const days = (lastSuccessAt: string | null, backfillDoneAt: Date | null = full) =>
    insightsLookback({ lastSuccessAt: lastSuccessAt ? new Date(lastSuccessAt) : null, backfillDoneAt }, now);

  it('reads everything once, then the last 14 days', () => {
    expect(insightsLookback(null, now)).toBe(90);
    expect(days('2026-12-27T05:00:00.000Z', null)).toBe(90);
    expect(days('2026-12-27T05:00:00.000Z')).toBe(14);
  });

  it('closes the hole after a login that was broken for weeks', () => {
    expect(days('2026-12-01T05:00:00.000Z')).toBe(28);
    expect(days('2026-06-01T05:00:00.000Z')).toBe(90);
  });
});

describe('ads numbers: one run', () => {
  const state = prisma.socialSyncState as unknown as Record<string, Mock>;
  const ranges = () =>
    graph.mock.calls.map(([, , , params]) => {
      const { since, until } = JSON.parse(params.time_range);
      return (Date.parse(until) - Date.parse(since)) / 86400000 + 1;
    });
  const marks = () => state.upsert.mock.calls.filter(([a]) => a.create.kind === 'ads.insights');

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    (prisma.adAccount.findMany as unknown as Mock).mockResolvedValue([
      { id: 'acc', externalId: 'act_1', accessTokenEncrypted: 'x', refreshNeeded: false, timezoneName: 'Asia/Kolkata', organizationId: 'o' },
    ]);
    state.findUnique.mockImplementation(async ({ where }: { where: { adAccountId_kind: { kind: string } } }) =>
      where.adAccountId_kind.kind === 'ads.insights' ? null : { backfillDoneAt: new Date() }
    );
  });

  it('notes a full read, also when the account had no ads', async () => {
    graph.mockResolvedValue([]);
    await syncInsights();
    expect(new Set(ranges())).toEqual(new Set([90]));
    expect(marks()).toHaveLength(1);
    expect(marks()[0][0].create).toMatchObject({ backfillDoneAt: expect.any(Date), lastSuccessAt: expect.any(Date) });
  });

  it('reads the newest days when Meta refuses the long read, without calling it complete', async () => {
    graph.mockRejectedValueOnce(new GraphApiError('Please reduce the amount of data', 500, 1)).mockResolvedValue([]);
    await syncInsights();
    expect(ranges()).toEqual([90, 14, 14, 14]);
    expect(marks()).toHaveLength(0);
  });
});
