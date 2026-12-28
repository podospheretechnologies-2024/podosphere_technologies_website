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
vi.mock('./integration.queue', () => ({
  getIntegrationQueue: () => ({ add: vi.fn() }),
  INTEGRATION_JOB: {},
}));
vi.mock('../analytics/analytics.queue', () => ({
  getAnalyticsQueue: () => ({ add: vi.fn().mockResolvedValue(undefined) }),
  ANALYTICS_JOB: {},
}));
vi.mock('../billing/plan.service', () => ({ planService: { assertChannelCapacity: vi.fn() } }));
vi.mock('../client-templates/client-template.service', () => ({
  clientTemplateService: { applyChannelBootstrap: vi.fn() },
}));
vi.mock('./providers/meta/meta-webhook-subscribe', () => ({
  trySubscribePageAfterConnect: vi.fn(),
  tryUnsubscribePageBeforeDisconnect: vi.fn(),
}));
const { authenticate, onDisconnect } = vi.hoisted(() => ({
  authenticate: vi.fn(),
  onDisconnect: vi.fn(),
}));
vi.mock('./core/integration.registry', () => ({
  integrationRegistry: {
    get: (identifier: string) => ({
      identifier,
      name: identifier,
      isBetweenSteps: false,
      authenticate,
      onDisconnect: identifier === 'pinterest' ? onDisconnect : undefined,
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
  integrationRepository: { findById: vi.fn(), upsert: vi.fn(), softDelete: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialSyncState: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    organization: { findUnique: vi.fn() },
    socialIntegration: { findMany: vi.fn(), count: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { integrationRepository } from './integration.repository';
import { integrationService } from './integration.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const starter = { organizationId: 'org-a', startedBy: 'user:u1' };

/** The agency comes back from the login at `providerIdentifier`. */
const connect = (providerIdentifier: string, refreshIntegrationId?: string) =>
  integrationService.completeConnect(
    { ...starter, providerIdentifier, codeVerifier: 'v', refreshIntegrationId },
    { code: 'c', state: 's' },
    starter
  );
const login = (internalId: string, fields: object = {}) => ({
  internalId,
  name: internalId,
  accessToken: 't',
  ...fields,
});
const upserts = () => vi.mocked(integrationRepository.upsert).mock.calls.map(([row]) => row);

beforeEach(() => {
  vi.clearAllMocks();
  redis.clear();
  db.organization!.findUnique!.mockResolvedValue({ maxChannels: 20 });
  db.socialIntegration!.count!.mockResolvedValue(1);
  db.socialIntegration!.findMany!.mockResolvedValue([]);
  vi.mocked(integrationRepository.upsert).mockImplementation(
    async (row) => ({ id: row.internalId, ...row }) as never
  );
});

describe('settings of a channel after a reconnect', () => {
  const channel = (additionalSettings: unknown, fields: object = {}) => {
    vi.mocked(integrationRepository.findById).mockResolvedValue({ internalId: 'me' } as never);
    db.socialIntegration!.findMany!.mockResolvedValue([
      { internalId: 'me', customerId: 'client-a', deletedAt: null, additionalSettings, ...fields },
    ]);
  };
  const settings = () => upserts()[0]!.additionalSettings;

  it('keeps a board that is still there and settings the login knows nothing about', async () => {
    channel({ boardId: 'usual', other: 1, grantedScopes: ['old'] });
    const metadata = { boardId: 'first', name: 'new' };
    const validSettings = { boardId: ['first', 'usual'] };
    authenticate.mockResolvedValue(login('me', { metadata, validSettings }));
    await connect('pinterest', 'channel-1');
    expect(settings()).toEqual({ boardId: 'usual', other: 1, name: 'new' });
  });

  it('takes the new board when the old one is gone or there was none', async () => {
    const validSettings = { boardId: ['first'] };
    authenticate.mockResolvedValue(login('me', { metadata: { boardId: 'first' }, validSettings }));
    for (const stored of [{ boardId: 'deleted' }, []]) {
      vi.mocked(integrationRepository.upsert).mockClear();
      channel(stored);
      await connect('pinterest', 'channel-1');
      expect(settings()).toEqual({ boardId: 'first' });
    }
  });

  it('takes what the login brings elsewhere, e.g. the Facebook Page of an Instagram account', async () => {
    channel({ metaUserId: 'old', facebookPageId: 'p-old' });
    const metadata = { metaUserId: 'new', facebookPageId: 'p-new' };
    authenticate.mockResolvedValue([login('me', { metadata })]);
    await connect('instagram', 'channel-1');
    expect(settings()).toEqual(metadata);
  });

  it('stores the scopes of this login', async () => {
    channel([]);
    authenticate.mockResolvedValue(login('me', { grantedScopes: ['a', 'b'] }));
    await connect('youtube', 'channel-1');
    expect(settings()).toEqual({ grantedScopes: ['a', 'b'] });
  });

  it('starts over for a new channel and for one that was removed', async () => {
    authenticate.mockResolvedValue(login('me'));
    await connect('youtube');
    expect(settings()).toEqual([]);
    vi.mocked(integrationRepository.upsert).mockClear();
    channel({ boardId: 'usual' }, { deletedAt: new Date() });
    const validSettings = { boardId: ['first', 'usual'] };
    authenticate.mockResolvedValue(login('me', { metadata: { boardId: 'first' }, validSettings }));
    await connect('pinterest');
    expect(settings()).toEqual({ boardId: 'first' });
  });
});

describe('the page picker', () => {
  it('has a list per provider that do not mix', async () => {
    authenticate.mockResolvedValueOnce([login('fb-1'), login('fb-2')]);
    await expect(connect('facebook')).resolves.toMatchObject({ pendingPages: true });
    authenticate.mockResolvedValueOnce([
      login('li-1', { grantedScopes: ['w_organization_social'] }),
      login('li-2'),
    ]);
    await expect(connect('linkedin-page')).resolves.toMatchObject({ pendingPages: true });
    expect(upserts()).toEqual([]);

    const ids = async (provider?: string) =>
      (await integrationService.listPendingPages('org-a', provider))?.pages.map(
        (page) => page.internalId
      );
    expect(await ids('facebook')).toEqual(['fb-1', 'fb-2']);
    expect(await ids('linkedin-page')).toEqual(['li-1', 'li-2']);
    expect(await ids('instagram')).toBeUndefined();
    expect(await integrationService.listPendingPages('org-b', 'facebook')).toBeNull();

    // A Facebook Page is not in the LinkedIn list, so its id does nothing there.
    const body = { provider: 'linkedin-page', internalIds: ['li-1', 'fb-1'] };
    await integrationService.savePendingPages('org-a', body);
    expect(upserts()).toMatchObject([
      {
        providerIdentifier: 'linkedin-page',
        internalId: 'li-1',
        additionalSettings: { grantedScopes: ['w_organization_social'] },
      },
    ]);
    await expect(integrationService.savePendingPages('org-a', body)).rejects.toThrow(/expired/);
    expect(await ids('facebook')).toEqual(['fb-1', 'fb-2']);
  });

  it('is not used for a personal LinkedIn profile', async () => {
    authenticate.mockResolvedValue(login('me'));
    await expect(connect('linkedin')).resolves.toMatchObject({ integrations: [{ id: 'me' }] });
  });
});

describe('removing a channel', () => {
  const channel = {
    id: 'channel-1',
    providerIdentifier: 'pinterest',
    internalId: 'me',
    accessToken: 'enc(at)',
    refreshToken: 'enc(rt)',
    additionalSettings: { boardId: 'b' },
  };

  it('tells the provider, and goes on when that fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(integrationRepository.findById).mockResolvedValue(channel as never);
    onDisconnect.mockRejectedValueOnce(new Error('platform is down'));
    await integrationService.remove('org-a', 'channel-1');
    expect(onDisconnect).toHaveBeenCalledWith({
      internalId: 'me',
      accessToken: 'at',
      refreshToken: 'rt',
      settings: { boardId: 'b' },
    });
    expect(integrationRepository.softDelete).toHaveBeenCalledWith('channel-1');
    warn.mockRestore();
  });

  it('does not wait forever for the provider', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(integrationRepository.findById).mockResolvedValue(channel as never);
    onDisconnect.mockReturnValueOnce(new Promise(() => {}));
    const removed = integrationService.remove('org-a', 'channel-1');
    await vi.advanceTimersByTimeAsync(10_000);
    await removed;
    expect(integrationRepository.softDelete).toHaveBeenCalledWith('channel-1');
    warn.mockRestore();
    vi.useRealTimers();
  });
});
