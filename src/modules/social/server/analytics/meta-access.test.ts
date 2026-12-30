import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { table, rows, jobs } = await vi.hoisted(async () => {
  const { fakeSavedAnswers } = await import('../saved-answers/saved-answer.fake');
  return { ...fakeSavedAnswers(), jobs: [] as (() => Promise<void>)[] };
});
vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ after: (run: () => Promise<void>) => void jobs.push(run) }));
vi.mock('@/shared/lib/crypto', () => ({
  decrypt: (saved: string) => (saved === 'encrypted' ? 'page-token-123' : saved),
}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({
    META_GRAPH_VERSION: 'v26.0',
    META_APP_ID: 'app',
    META_APP_SECRET: 'app-secret',
  }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialSavedAnswer: {
      ...table,
      update: ({ where, data }: { where: { provider_accountId_kind_key: object }; data: object }) =>
        table.updateMany({ where: { ...where.provider_accountId_kind_key }, data }),
    },
    socialSyncState: { findMany: vi.fn() },
    socialInsightDaily: { findMany: vi.fn(), groupBy: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import {
  checkMetaAccess,
  checkMetaAccessOf,
  renewMetaAccess,
  saveMetaAccess,
  type MetaAccessIntegration,
} from './meta-access';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const channel = {
  id: 'ch-1',
  organizationId: 'org-1',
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
/** What the daily job does, and then what the page shows. */
async function checked(of: MetaAccessIntegration = channel) {
  await saveMetaAccess([of]);
  return checkMetaAccess(of);
}
const failing = { lastError: REFUSED, lastSuccessAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  rows.length = 0;
  jobs.length = 0;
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
    const access = await checked();
    expect(access).toMatchObject({
      tokenValid: true,
      missing: ['instagram_manage_insights'],
      reason: 'permission',
    });
    const written = JSON.stringify([access, rows, vi.mocked(console.warn).mock.calls]);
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
    expect((await checked()).missing).toEqual(['instagram_manage_insights']);
  });

  it('points at ads_read when Meta refuses although the rest is approved', async () => {
    saved(failing);
    expect(await checked()).toMatchObject({
      missing: ['ads_read'],
      reason: 'permission',
    });
    // Approved now, so the saved refusal is from before the reconnect.
    meta({ is_valid: true, scopes: [...ALL, 'ads_management'] });
    expect(await checked()).toMatchObject({ missing: [], reason: 'waiting' });
  });

  it('does not ask for another reconnect over ads_read while the numbers work', async () => {
    // As the state is right after a reconnect.
    saved({ lastError: null, lastSuccessAt: null, failures: 0 });
    expect(await checked()).toMatchObject({ missing: [], reason: 'waiting' });

    const oneBadRun = { lastError: REFUSED, lastSuccessAt: new Date(), failures: 1 };
    saved(oneBadRun);
    expect(await checked()).toMatchObject({ missing: [], reason: 'ok' });
    fetchMock.mockRejectedValue(new Error('offline'));
    expect((await checked()).reason).toBe('ok');

    meta({ is_valid: true, scopes: ALL });
    saved({ ...oneBadRun, failures: 2 });
    expect(await checked()).toMatchObject({
      missing: ['ads_read'],
      reason: 'permission',
    });
  });

  it('never says "no numbers yet" about a channel that has some', async () => {
    const error = { lastError: '(#2) Service temporarily unavailable', failures: 1 };
    saved({ ...error, lastSuccessAt: new Date() });
    expect((await checked()).reason).toBe('ok');
    // Numbers from before the sync noted its runs.
    saved({ ...error, lastSuccessAt: null }, 500, true);
    expect((await checked()).reason).toBe('ok');
    saved({ ...error, lastSuccessAt: null });
    expect((await checked()).reason).toBe('waiting');
  });

  it('says that the connection expired', async () => {
    saved(failing);
    meta({ is_valid: false });
    expect(await checked()).toMatchObject({ tokenValid: false, reason: 'token' });
    fetchMock.mockClear();
    saved({ lastError: null, lastSuccessAt: new Date() });
    expect((await checked({ ...channel, refreshNeeded: true })).reason).toBe('token');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('knows a small account and one that only has to wait', async () => {
    saved({ lastError: null, lastSuccessAt: new Date() }, 60);
    expect((await checked()).reason).toBe('small_account');
    saved(null);
    expect((await checked()).reason).toBe('waiting');
  });

  it('is read from the database on the page, and asked for once a day by the job', async () => {
    saved({ lastError: null, lastSuccessAt: new Date() });
    expect((await checked()).reason).toBe('ok');
    expect(fetchMock).not.toHaveBeenCalled();

    saved(failing);
    meta({ is_valid: true, scopes: [] });
    expect((await checked()).missing).toEqual([...ALL, 'ads_read']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (let open = 0; open < 5; open += 1) await checkMetaAccess(channel);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(jobs).toHaveLength(0);

    // The button asks now, and the page shows that answer.
    meta({ is_valid: true, scopes: ALL });
    expect((await checkMetaAccess(channel, { force: true })).missing).toEqual(['ads_read']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await checkMetaAccess(channel)).missing).toEqual(['ads_read']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never waits for Meta on the page; what was never read is asked for after it', async () => {
    saved(failing);
    fetchMock.mockReturnValue(new Promise(() => {}));
    // Nothing says yet that a permission is missing.
    expect(await checkMetaAccess(channel)).toMatchObject({ reason: 'checking', missing: [] });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockRejectedValue(new Error('offline'));
    await jobs.shift()!();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Opened again within five minutes: not asked again, and what Meta refused counts again.
    expect((await checkMetaAccess(channel)).reason).toBe('permission');
    await jobs.shift()!();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('has the answer when the page looks again, and the button never says "checking"', async () => {
    saved(failing);
    expect((await checkMetaAccess(channel)).reason).toBe('checking');
    await jobs.shift()!();
    expect(await checkMetaAccess(channel)).toMatchObject({
      reason: 'permission',
      missing: ['ads_read'],
    });
    rows.length = 0;
    fetchMock.mockRejectedValue(new Error('offline'));
    expect((await checkMetaAccess(channel, { force: true })).reason).toBe('permission');
  });

  it('shows no answer about the old connection after a reconnect', async () => {
    saved(failing);
    meta({ is_valid: false });
    expect((await checked()).reason).toBe('token');

    // Before anything was read again: another token has no answer yet.
    const again = { ...channel, accessToken: 'new-token' };
    expect((await checkMetaAccess(again)).tokenValid).toBe(true);

    // Meta gives the same token with more permissions.
    meta({ is_valid: true, scopes: [...ALL, 'ads_read'] });
    await renewMetaAccess(channel);
    expect(await checkMetaAccess(channel)).toMatchObject({ tokenValid: true, missing: [] });
    expect(rows).toHaveLength(1);
  });

  it('keeps the saved answer when Meta or the database fails', async () => {
    saved(failing);
    meta({ is_valid: true, scopes: ['ads_read'] });
    await checked();
    fetchMock.mockRejectedValue(new Error('offline'));
    expect((await checkMetaAccess(channel, { force: true })).reason).toBe('permission');
    expect((await checkMetaAccess(channel)).missing).toEqual(ALL);
    db.socialSyncState.findMany.mockRejectedValue(new Error('busy'));
    expect((await checkMetaAccess(channel)).missing).toEqual(ALL);
  });

  it('waits five seconds at most on the button', async () => {
    vi.useFakeTimers();
    saved(failing);
    fetchMock.mockReturnValue(new Promise(() => {}));
    const waiting = checkMetaAccess(channel, { force: true });
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await waiting).reason).toBe('permission');
  });
});

describe('the daily check', () => {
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
    await saveMetaAccess(channels);
    expect(fetchMock).toHaveBeenCalledTimes(10);
    expect(most).toBe(4);
    for (const query of [
      db.socialSyncState.findMany,
      db.socialInsightDaily.findMany,
      db.socialInsightDaily.groupBy,
    ]) {
      expect(query).toHaveBeenCalledTimes(1);
    }
    const access = await checkMetaAccessOf(channels);
    expect([...access.keys()]).toEqual(channels.map(({ id }) => id));
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it('leaves out channels that wait for a reconnect or work', async () => {
    saved({ lastError: null, lastSuccessAt: new Date() });
    await saveMetaAccess([channel, { ...channel, id: 'ch-2', refreshNeeded: true }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
