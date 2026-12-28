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
  },
}));
vi.mock('../integrations/providers/meta/graph-client', async (original) => ({
  ...(await original<typeof import('../integrations/providers/meta/graph-client')>()),
  graphGetAll: vi.fn(),
}));

import { prisma } from '@/shared/lib/prisma';
import { GraphApiError, graphGetAll } from '../integrations/providers/meta/graph-client';
import { syncStructure } from './ads.worker';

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
