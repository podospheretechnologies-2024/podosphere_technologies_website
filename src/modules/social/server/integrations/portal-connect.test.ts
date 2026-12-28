import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('@/shared/lib/crypto', () => ({
  encrypt: (v: string) => `enc(${v})`,
  decrypt: (v: string) => v.slice(4, -1),
}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('./integration.queue', () => ({ getIntegrationQueue: vi.fn(), INTEGRATION_JOB: {} }));
const addAnalyticsJob = vi.fn();
vi.mock('../analytics/analytics.queue', () => ({
  getAnalyticsQueue: () => ({ add: async (...args: unknown[]) => addAnalyticsJob(...args) }),
  ANALYTICS_JOB: {},
}));
const assertChannelCapacity = vi.fn();
vi.mock('../billing/plan.service', () => ({
  planService: { assertChannelCapacity: () => assertChannelCapacity() },
}));
vi.mock('../client-templates/client-template.service', () => ({
  clientTemplateService: { applyChannelBootstrap: vi.fn() },
}));
vi.mock('./providers/meta/meta-webhook-subscribe', () => ({
  trySubscribePageAfterConnect: vi.fn(),
  tryUnsubscribePageBeforeDisconnect: vi.fn(),
}));
const authenticate = vi.fn();
vi.mock('./core/integration.registry', () => ({
  integrationRegistry: {
    get: () => ({
      identifier: 'facebook',
      name: 'Facebook',
      isBetweenSteps: false,
      isConfigured: () => true,
      generateAuthUrl: async () => ({
        url: 'https://example.com/oauth',
        state: 's',
        codeVerifier: 'v',
      }),
      authenticate: () => authenticate(),
    }),
  },
}));
const redis = new Map<string, string>();
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    set: async (key: string, value: string) => redis.set(key, value),
    get: async (key: string) => redis.get(key) ?? null,
    getdel: async (key: string) => {
      const value = redis.get(key) ?? null;
      redis.delete(key);
      return value;
    },
  },
}));
vi.mock('./integration.repository', () => ({
  integrationRepository: { findById: vi.fn(), upsert: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    socialIntegration: { findMany: vi.fn(), count: vi.fn() },
    socialSyncState: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { integrationRepository } from './integration.repository';
import { integrationService, type ConnectStarter } from './integration.service';
import { oauthStateStore, startedByClient, startedByUser } from './oauth-state';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const page = (internalId: string) => ({ internalId, name: internalId, accessToken: 't' });
const session = {
  approverId: 'login-1',
  organizationId: 'org-a',
  customerId: 'client-1',
  mustChangePassword: false,
};
const client: ConnectStarter = {
  organizationId: 'org-a',
  customerId: 'client-1',
  startedBy: startedByClient(session),
};
const callback = { code: 'c', state: 's' };

async function finish(starter: ConnectStarter = client) {
  const state = await integrationService.takeConnectState('facebook', callback);
  return integrationService.completeConnect(state, callback, starter);
}

const startInPortal = (refresh?: string, customerId = 'client-1', provider = 'facebook') =>
  integrationService.getConnectUrl('org-a', provider, refresh, customerId, {
    fromPortal: true,
    startedBy: client.startedBy,
  });

const savedIds = () =>
  vi.mocked(integrationRepository.upsert).mock.calls.map(([row]) => row.internalId);

beforeEach(async () => {
  vi.clearAllMocks();
  redis.clear();
  assertChannelCapacity.mockResolvedValue(undefined);
  await oauthStateStore.save('s', {
    organizationId: 'org-a',
    providerIdentifier: 'facebook',
    codeVerifier: 'v',
    customerId: 'client-1',
    fromPortal: true,
    startedBy: client.startedBy,
  });
  authenticate.mockResolvedValue([page('p1')]);
  db.organization.findUnique.mockResolvedValue({ maxChannels: 20 });
  db.socialIntegration.count.mockResolvedValue(1);
  db.socialIntegration.findMany.mockResolvedValue([]);
  vi.mocked(integrationRepository.upsert).mockImplementation(
    async (row) => ({ id: row.internalId, ...row }) as never
  );
});

describe('starting a connection in the client portal', () => {
  it('reconnects only a channel of that client', async () => {
    vi.mocked(integrationRepository.findById).mockResolvedValue({
      providerIdentifier: 'facebook',
      customerId: 'client-2',
    } as never);
    await expect(startInPortal('channel-1', 'client-1')).rejects.toMatchObject({ status: 404 });
    await expect(startInPortal('channel-1', 'client-2')).resolves.toEqual({
      url: 'https://example.com/oauth',
    });
  });

  it('adds Facebook and Instagram only', async () => {
    await expect(startInPortal(undefined, 'client-1', 'instagram')).resolves.toBeTruthy();
    await expect(startInPortal(undefined, 'client-1', 'linkedin')).rejects.toMatchObject({
      code: 'not_allowed',
    });
  });

  it('sends the client to their agency when the plan is full', async () => {
    assertChannelCapacity.mockRejectedValue(new HttpError(402, 'Channel limit reached'));
    await expect(startInPortal()).rejects.toThrow(/Ask your agency/);
    db.socialIntegration.count.mockResolvedValue(20);
    await expect(finish()).rejects.toThrow(/Ask your agency/);
  });
});

describe('finishing a connection', () => {
  it.each<[string, Partial<ConnectStarter>]>([
    ['another client', { customerId: 'client-2' }],
    ['another login of the same client', { startedBy: startedByClient({ approverId: 'login-2' }) }],
    [
      'staff who look at the portal',
      { startedBy: startedByClient({ approverId: 'login-1', agencyPreview: true }) },
    ],
    ['a team login', { customerId: undefined, startedBy: startedByUser('u1') }],
    ['another workspace', { organizationId: 'org-b' }],
  ])('is refused for %s', async (_who, other) => {
    await expect(finish({ ...client, ...other })).rejects.toMatchObject({ code: 'expired' });
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('is refused for a client when the team started it, and for a colleague', async () => {
    const teamState = {
      organizationId: 'org-a',
      providerIdentifier: 'facebook',
      codeVerifier: 'v',
      customerId: 'client-1',
      startedBy: startedByUser('u1'),
    };
    for (const starter of [client, { organizationId: 'org-a', startedBy: startedByUser('u2') }]) {
      await oauthStateStore.save('s', teamState);
      await expect(finish(starter)).rejects.toMatchObject({ status: 400 });
    }
    await oauthStateStore.save('s', teamState);
    await expect(
      finish({ organizationId: 'org-a', startedBy: startedByUser('u1') })
    ).resolves.toMatchObject({ fromPortal: false });
  });

  it('works once', async () => {
    await expect(finish()).resolves.toMatchObject({ fromPortal: true });
    await expect(finish()).rejects.toMatchObject({ code: 'expired' });
    expect(savedIds()).toEqual(['p1']);
  });
});

describe('after a channel is connected', () => {
  it('its older numbers are fetched, under a job id the queue accepts', async () => {
    await finish();
    expect(addAnalyticsJob).toHaveBeenCalledTimes(1);
    // BullMQ refuses a custom id with a colon.
    expect(addAnalyticsJob.mock.calls[0][2].jobId).toBe('meta.backfill-p1');
  });

  it('the saved reason for missing numbers is gone, and a failure there stops nothing', async () => {
    db.socialSyncState.updateMany.mockRejectedValueOnce(new Error('busy'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    await finish();
    expect(db.socialSyncState.updateMany).toHaveBeenCalledWith({
      where: { integrationId: 'p1', kind: 'insights' },
      data: { lastError: null, failures: 0 },
    });
    expect(savedIds()).toEqual(['p1']);
  });
});

describe('several accounts on one login', () => {
  const taken = [
    { internalId: 'own', customerId: 'client-1', disabled: false },
    { internalId: 'other', customerId: 'client-2', disabled: false },
    { internalId: 'none', customerId: null, disabled: false },
    { internalId: 'off', customerId: 'client-1', disabled: true },
  ];

  it('saves the one new account and leaves the ones the agency manages alone', async () => {
    authenticate.mockResolvedValue(['new', 'own', 'other', 'none', 'off'].map(page));
    db.socialIntegration.findMany.mockResolvedValueOnce(taken);
    const { integrations } = await finish();
    expect(integrations.map((row) => row.id)).toEqual(['new', 'own']);
    expect(integrations.every((row) => row.customerId === 'client-1')).toBe(true);
  });

  it('saves nothing until the client picks, and then only what they ticked', async () => {
    authenticate.mockResolvedValue(['a', 'b', 'other'].map(page));
    db.socialIntegration.findMany.mockResolvedValueOnce(taken);
    await expect(finish()).resolves.toMatchObject({ pendingPages: true, integrations: [] });
    expect(savedIds()).toEqual([]);

    const pages = await integrationService.listPortalPages(session);
    expect(pages.map((row) => row.internalId)).toEqual(['a', 'b']);
    expect(JSON.stringify(pages)).not.toMatch(/token|enc\(/i);
    expect(await integrationService.listPortalPages({ ...session, approverId: 'login-2' })).toEqual(
      []
    );
    await expect(
      integrationService.savePortalPages({ ...session, approverId: 'login-2' }, ['a'])
    ).rejects.toMatchObject({ code: 'expired' });

    // "other" was never offered, so sending its id does nothing.
    await integrationService.savePortalPages(session, ['b', 'other']);
    expect(savedIds()).toEqual(['b']);
    expect(vi.mocked(integrationRepository.upsert).mock.calls[0]![0]).toMatchObject({
      customerId: 'client-1',
      accessToken: 'enc(t)',
    });
    await expect(integrationService.savePortalPages(session, ['a'])).rejects.toMatchObject({
      code: 'expired',
    });
  });

  it('lets the client tick fewer when the plan has no room for all', async () => {
    authenticate.mockResolvedValue(['a', 'b'].map(page));
    db.organization.findUnique.mockResolvedValue({ maxChannels: 2 });
    await finish();
    await expect(integrationService.savePortalPages(session, ['a', 'b'])).rejects.toMatchObject({
      code: 'no_room',
    });
    await integrationService.savePortalPages(session, ['a']);
    expect(savedIds()).toEqual(['a']);
  });

  it('says so when the only account is already managed by the agency', async () => {
    authenticate.mockResolvedValue([page('other')]);
    db.socialIntegration.findMany.mockResolvedValueOnce(taken);
    await expect(finish()).rejects.toThrow(/Your agency manages this account/);
    expect(savedIds()).toEqual([]);
  });
});
