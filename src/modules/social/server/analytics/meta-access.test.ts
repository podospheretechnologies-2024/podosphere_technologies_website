import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { cache } = vi.hoisted(() => ({
  cache: { get: vi.fn(), set: vi.fn() },
}));
vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'page-token-123' }));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({
    META_GRAPH_VERSION: 'v26.0',
    META_APP_ID: 'app',
    META_APP_SECRET: 'app-secret',
  }),
}));
vi.mock('@/shared/lib/redis', () => ({ redis: cache }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialSyncState: { findMany: vi.fn() },
    socialInsightDaily: { findMany: vi.fn(), groupBy: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { checkMetaAccess, checkMetaAccessOf } from './meta-access';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const channel = {
  id: 'ch-1',
  providerIdentifier: 'instagram',
  internalId: 'ig-1',
  accessToken: 'encrypted',
  refreshNeeded: false,
  additionalSettings: { facebookPageId: 'page-1' },
};
const ALL = ['instagram_basic', 'instagram_manage_insights', 'pages_read_engagement'];
const REFUSED = '(#10) Application does not have permission for this action';
const fetchMock = vi.fn();

function meta(data: object) {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ data })));
}
function saved(state: object | null, followers = 500, days = false) {
  const of = { integrationId: 'ch-1' };
  db.socialSyncState.findMany.mockResolvedValue(state ? [{ ...of, ...state }] : []);
  db.socialInsightDaily.findMany.mockResolvedValue([{ ...of, value: followers }]);
  db.socialInsightDaily.groupBy.mockResolvedValue(days ? [of] : []);
}
const failing = { lastError: REFUSED, lastSuccessAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  cache.get.mockResolvedValue(null);
  cache.set.mockResolvedValue('OK');
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  meta({ is_valid: true, scopes: ALL });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('checkMetaAccess', () => {
  it('names the missing permission and never the token', async () => {
    saved({ lastError: `${REFUSED} access_token=page-token-123`, lastSuccessAt: null });
    meta({ is_valid: true, scopes: ['instagram_basic', 'pages_read_engagement', 'ads_read'] });
    const access = await checkMetaAccess(channel);
    expect(access).toMatchObject({
      tokenValid: true,
      missing: ['instagram_manage_insights'],
      reason: 'permission',
    });
    const written = JSON.stringify([
      access,
      cache.set.mock.calls,
      vi.mocked(console.warn).mock.calls,
    ]);
    expect(written).not.toContain('page-token-123');
    expect(written).not.toContain('app-secret');
  });

  it('counts a permission given for another account only as missing', async () => {
    saved(failing);
    meta({
      is_valid: true,
      scopes: [...ALL, 'ads_read'],
      granular_scopes: [
        { scope: 'instagram_manage_insights', target_ids: ['another-ig'] },
        { scope: 'instagram_basic', target_ids: ['ig-1'] },
        { scope: 'pages_read_engagement', target_ids: ['page-1'] },
      ],
    });
    expect((await checkMetaAccess(channel)).missing).toEqual(['instagram_manage_insights']);
  });

  it('points at ads_read when Meta refuses although the rest is approved', async () => {
    saved(failing);
    expect(await checkMetaAccess(channel)).toMatchObject({
      missing: ['ads_read'],
      reason: 'permission',
    });
    // Approved now, so the saved refusal is from before the reconnect.
    meta({ is_valid: true, scopes: [...ALL, 'ads_management'] });
    expect(await checkMetaAccess(channel)).toMatchObject({ missing: [], reason: 'waiting' });
  });

  it('does not ask for another reconnect over ads_read while the numbers work', async () => {
    // As the state is right after a reconnect.
    saved({ lastError: null, lastSuccessAt: null, failures: 0 });
    expect(await checkMetaAccess(channel)).toMatchObject({ missing: [], reason: 'waiting' });

    const oneBadRun = { lastError: REFUSED, lastSuccessAt: new Date(), failures: 1 };
    saved(oneBadRun);
    expect(await checkMetaAccess(channel)).toMatchObject({ missing: [], reason: 'ok' });
    fetchMock.mockRejectedValue(new Error('offline'));
    expect((await checkMetaAccess(channel)).reason).toBe('ok');

    meta({ is_valid: true, scopes: ALL });
    saved({ ...oneBadRun, failures: 2 });
    expect(await checkMetaAccess(channel)).toMatchObject({
      missing: ['ads_read'],
      reason: 'permission',
    });
  });

  it('never says "no numbers yet" about a channel that has some', async () => {
    const error = { lastError: '(#2) Service temporarily unavailable', failures: 1 };
    saved({ ...error, lastSuccessAt: new Date() });
    expect((await checkMetaAccess(channel)).reason).toBe('ok');
    // Numbers from before the sync noted its runs.
    saved({ ...error, lastSuccessAt: null }, 500, true);
    expect((await checkMetaAccess(channel)).reason).toBe('ok');
    saved({ ...error, lastSuccessAt: null });
    expect((await checkMetaAccess(channel)).reason).toBe('waiting');
  });

  it('says that the connection expired', async () => {
    saved(failing);
    meta({ is_valid: false });
    expect(await checkMetaAccess(channel)).toMatchObject({ tokenValid: false, reason: 'token' });
    fetchMock.mockClear();
    saved({ lastError: null, lastSuccessAt: new Date() });
    expect((await checkMetaAccess({ ...channel, refreshNeeded: true })).reason).toBe('token');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('knows a small account and one that only has to wait', async () => {
    saved({ lastError: null, lastSuccessAt: new Date() }, 60);
    expect((await checkMetaAccess(channel)).reason).toBe('small_account');
    saved(null);
    expect((await checkMetaAccess(channel)).reason).toBe('waiting');
  });

  it('asks Meta only when something is wrong, once an hour, or again on request', async () => {
    saved({ lastError: null, lastSuccessAt: new Date() });
    expect((await checkMetaAccess(channel)).reason).toBe('ok');
    expect(fetchMock).not.toHaveBeenCalled();

    saved(failing);
    cache.get.mockResolvedValue(JSON.stringify({ valid: true, scopes: [] }));
    expect((await checkMetaAccess(channel)).missing).toEqual([...ALL, 'ads_read']);
    expect(fetchMock).not.toHaveBeenCalled();

    expect((await checkMetaAccess(channel, { force: true })).missing).toEqual(['ads_read']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cache.set.mock.calls[0].slice(2)).toEqual(['EX', 3600]);
  });

  it('still answers when Meta, Redis or the database fails', async () => {
    saved(failing);
    fetchMock.mockRejectedValue(new Error('offline'));
    cache.get.mockRejectedValue(new Error('no redis'));
    expect((await checkMetaAccess(channel)).reason).toBe('permission');
    db.socialSyncState.findMany.mockRejectedValue(new Error('busy'));
    expect((await checkMetaAccess(channel)).reason).toBe('waiting');
  });

  it('does not wait for a Redis that hangs', async () => {
    vi.useFakeTimers();
    saved(failing);
    cache.get.mockReturnValue(new Promise(() => {}));
    const waiting = checkMetaAccess(channel);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await waiting).reason).toBe('permission');
  });

  it('remembers for a few minutes that Meta did not answer', async () => {
    saved(failing);
    fetchMock.mockRejectedValue(new Error('offline'));
    await checkMetaAccess(channel);
    expect(cache.set.mock.calls).toEqual([[expect.any(String), 'null', 'EX', 300, 'NX']]);
    fetchMock.mockClear();
    cache.get.mockResolvedValue('null');
    expect((await checkMetaAccess(channel)).reason).toBe('permission');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('checkMetaAccessOf', () => {
  const channels = Array.from({ length: 10 }, (_, index) => ({ ...channel, id: `ch-${index}` }));

  it('reads many channels with three queries and asks Meta four at a time', async () => {
    saved(null);
    let open = 0;
    let most = 0;
    fetchMock.mockImplementation(async () => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 1));
      open -= 1;
      return new Response(JSON.stringify({ data: { is_valid: true, scopes: ALL } }));
    });
    const access = await checkMetaAccessOf(channels);
    expect([...access.keys()]).toEqual(channels.map(({ id }) => id));
    expect(fetchMock).toHaveBeenCalledTimes(10);
    expect(most).toBe(4);
    for (const query of [
      db.socialSyncState.findMany,
      db.socialInsightDaily.findMany,
      db.socialInsightDaily.groupBy,
    ]) {
      expect(query).toHaveBeenCalledTimes(1);
    }
  });

  it('takes five seconds at most for all of them together', async () => {
    vi.useFakeTimers();
    saved(null);
    fetchMock.mockReturnValue(new Promise(() => {}));
    const waiting = checkMetaAccessOf(channels);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await waiting).size).toBe(10);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
