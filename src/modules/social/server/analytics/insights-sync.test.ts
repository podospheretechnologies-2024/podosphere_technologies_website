import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({}) }));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'plain-token' }));
vi.mock('../inbox/inbox.service', () => ({ backfillInboxContactNames: vi.fn() }));
vi.mock('../integrations/integration.repository', () => ({
  integrationRepository: { markRefreshNeeded: vi.fn() },
}));
vi.mock('./account-insights', () => ({
  fetchAccountInsightsDetailed: vi.fn(),
  fetchAudienceDemographics: vi.fn(),
}));
vi.mock('./post-metrics', () => ({ fetchPostMetrics: vi.fn() }));
vi.mock('./meta-access', () => ({ saveMetaAccess: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    upsert: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
  });
  return {
    prisma: {
      socialIntegration: model(),
      socialExternalPost: model(),
      socialInsightDaily: model(),
      socialSyncState: model(),
      socialAudienceSnapshot: model(),
      socialCompetitor: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { GraphApiError } from '../integrations/providers/meta/graph-client';
import { integrationRepository } from '../integrations/integration.repository';
import { fetchAccountInsightsDetailed, fetchAudienceDemographics } from './account-insights';
import { ANALYTICS_JOB } from './analytics.queue';
import { processJob } from './analytics.worker';
import { saveMetaAccess } from './meta-access';
import { fetchPostMetrics } from './post-metrics';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const account = {
  id: 'ig',
  organizationId: 'org-a',
  providerIdentifier: 'instagram',
  internalId: '17',
  accessToken: 'enc',
};
const daily = () =>
  processJob({ name: ANALYTICS_JOB.syncDailyInsights, data: { organizationId: 'org-a' } });
const saved = () =>
  Object.fromEntries(
    db.socialInsightDaily.upsert.mock.calls.map(([{ create }]) => [create.metric, create.value])
  );
const state = () => db.socialSyncState.upsert.mock.calls[0][0];

beforeEach(() => {
  vi.clearAllMocks();
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{"followers_count":480}'))
  );
  db.socialIntegration.findMany.mockResolvedValue([account]);
  db.socialAudienceSnapshot.findFirst.mockResolvedValue(null);
  vi.mocked(fetchAccountInsightsDetailed).mockReset();
  vi.mocked(fetchAccountInsightsDetailed).mockResolvedValue({ values: {}, errors: [] });
  vi.mocked(fetchAudienceDemographics).mockResolvedValue({ snapshots: [], errors: [] });
});

describe('daily insights', () => {
  it('saves every number and notes the success', async () => {
    vi.mocked(fetchAccountInsightsDetailed).mockResolvedValue({
      values: { reach: 10, 'reach.followers': 4, follows: 0 },
      errors: [{ metric: 'reposts', code: 100, message: 'no' }],
    });
    await daily();
    expect(saved()).toEqual({ followers: 480, reach: 10, 'reach.followers': 4, follows: 0 });
    expect(state().where.integrationId_kind).toEqual({ integrationId: 'ig', kind: 'insights' });
    expect(state().update).toMatchObject({ lastError: null, failures: 0 });
    expect(state().update.lastSuccessAt).toBeInstanceOf(Date);
  });

  it('checks the permissions once the numbers are noted, and a failure there ends nothing', async () => {
    vi.mocked(saveMetaAccess).mockImplementationOnce(async () => {
      expect(db.socialSyncState.upsert).toHaveBeenCalled();
      throw new Error('database away');
    });
    await expect(daily()).resolves.toBeUndefined();
    expect(saveMetaAccess).toHaveBeenCalledExactlyOnceWith([account]);
  });

  it("keeps the followers and notes Meta's reason when a permission is missing", async () => {
    vi.mocked(fetchAccountInsightsDetailed).mockResolvedValue({
      values: {},
      errors: [{ metric: 'reach', code: 10, message: '(#10) No permission' }],
      refused: true,
    });
    await daily();
    expect(fetchAccountInsightsDetailed).toHaveBeenCalledTimes(1);
    expect(saved()).toEqual({ followers: 480 });
    expect(state().create).toMatchObject({
      organizationId: 'org-a',
      lastError: '(#10) No permission',
      failures: 1,
    });
    expect(state().update).not.toHaveProperty('lastSuccessAt');
  });

  it('asks for a reconnect on a dead token, without saving the token', async () => {
    vi.mocked(fetchAccountInsightsDetailed).mockResolvedValue({
      values: {},
      errors: [],
      stopped: new GraphApiError('Expired access_token=EAAsecretsecret', 400, 190),
    });
    await daily();
    expect(integrationRepository.markRefreshNeeded).toHaveBeenCalledWith('ig');
    expect(state().create.lastError).toBe('Expired access_token=***');
  });

  /** Two channels; `answer` says what Meta gives for a channel's main or further numbers. */
  function twoChannels(answer: (id: string, part: string) => object) {
    db.socialIntegration.findMany.mockResolvedValue([
      account,
      { ...account, id: 'ig-2', internalId: '18' },
    ]);
    vi.mocked(fetchAccountInsightsDetailed).mockImplementation(
      async (_config, _provider, id, _token, part) => ({
        values: {},
        errors: [],
        ...answer(id, part),
      })
    );
  }
  const savedRows = () =>
    db.socialInsightDaily.upsert.mock.calls
      .map(([{ create }]) => `${create.integrationId} ${create.metric}`)
      .filter((row) => !row.endsWith('followers'));

  it('saves the main numbers of all channels before Meta stops the further ones', async () => {
    const stopped = new GraphApiError('slow down', 400, 4);
    twoChannels((_, part) =>
      part === 'main' ? { values: { reach: 1 } } : { values: { likes: 2 }, stopped }
    );
    await expect(daily()).resolves.toBeUndefined();
    expect(savedRows()).toEqual(['ig reach', 'ig-2 reach', 'ig likes']);
    expect(fetchAccountInsightsDetailed).toHaveBeenCalledTimes(3);
  });

  it('goes on with the other channels when only one is over its own limit', async () => {
    const stopped = new GraphApiError('too many calls to this account', 400, 80002);
    twoChannels((id) =>
      id === '17' ? { values: { reach: 1 }, stopped } : { values: { reach: 5 } }
    );
    await daily();
    expect(savedRows()).toEqual(['ig reach', 'ig-2 reach', 'ig-2 reach']);
  });

  it('tries the job again when Meta stops the main numbers, and keeps what came', async () => {
    const stopped = new GraphApiError('slow down', 400, 4);
    twoChannels(() => ({ values: { reach: 1 }, stopped }));
    await expect(daily()).rejects.toBe(stopped);
    expect(savedRows()).toEqual(['ig reach']);
  });

  it('still finishes when the note cannot be saved', async () => {
    db.socialSyncState.upsert.mockRejectedValueOnce(new Error('busy'));
    await expect(daily()).resolves.toBeUndefined();
  });
});

describe('audience', () => {
  it('writes nothing for an empty audience', async () => {
    await daily();
    expect(fetchAudienceDemographics).toHaveBeenCalled();
    expect(db.socialAudienceSnapshot.upsert).not.toHaveBeenCalled();
  });

  it('saves one row per group and breakdown for this month', async () => {
    const rows = [{ key: 'IN', value: 200 }];
    vi.mocked(fetchAudienceDemographics).mockResolvedValue({
      snapshots: [{ kind: 'follower', breakdown: 'country', rows }],
      errors: [],
    });
    await daily();
    const { create } = db.socialAudienceSnapshot.upsert.mock.calls[0][0];
    expect(create).toMatchObject({ integrationId: 'ig', kind: 'follower', rows });
    expect(create.month.toISOString()).toMatch(/^\d{4}-\d{2}-01T00:00:00\.000Z$/);
  });

  it('is not read again within half a day, and a failure does not fail the job', async () => {
    db.socialAudienceSnapshot.findFirst.mockResolvedValueOnce({ id: 's' });
    await daily();
    expect(fetchAudienceDemographics).not.toHaveBeenCalled();

    vi.mocked(fetchAudienceDemographics).mockRejectedValue(new GraphApiError('slow down', 400, 4));
    await expect(daily()).resolves.toBeUndefined();
  });
});

describe('post numbers', () => {
  it('adds the extra numbers and keeps the ones Meta left out', async () => {
    const post = {
      id: 'p1',
      integrationId: 'ig',
      externalId: 'm1',
      type: 'video',
      publishedAt: new Date(),
      likes: 5,
      reach: 90,
      extraMetrics: { follows: 2, skipRate: 50 },
    };
    db.socialExternalPost.findMany.mockResolvedValue([post]);
    vi.mocked(fetchPostMetrics).mockResolvedValue({
      metrics: { likes: 6 } as never,
      extra: { skipRate: 40 },
      unavailable: false,
      error: 'timeout',
    });
    await processJob({ name: ANALYTICS_JOB.syncPostMetrics, data: {} });
    expect(db.socialExternalPost.update.mock.calls[0][0].data).toMatchObject({
      likes: 6,
      reach: 90,
      extraMetrics: { follows: 2, skipRate: 40 },
    });
  });

  it('leaves the other posts of a channel over its own limit for the next run', async () => {
    const post = { integrationId: 'ig', type: 'video', publishedAt: new Date() };
    db.socialExternalPost.findMany.mockResolvedValue([
      { ...post, id: 'p1', externalId: 'm1' },
      { ...post, id: 'p2', externalId: 'm2' },
    ]);
    vi.mocked(fetchPostMetrics).mockClear();
    vi.mocked(fetchPostMetrics).mockRejectedValue(new GraphApiError('slow down', 400, 80002));
    await processJob({ name: ANALYTICS_JOB.syncPostMetrics, data: {} });
    expect(fetchPostMetrics).toHaveBeenCalledTimes(1);
  });
});
