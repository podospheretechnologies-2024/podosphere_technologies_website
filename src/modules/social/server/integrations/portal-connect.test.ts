import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('@/shared/lib/crypto', () => ({ encrypt: (v: string) => v, decrypt: (v: string) => v }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('./integration.queue', () => ({ getIntegrationQueue: vi.fn(), INTEGRATION_JOB: {} }));
vi.mock('../analytics/analytics.queue', () => ({
  getAnalyticsQueue: () => ({ add: async () => undefined }),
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
vi.mock('./oauth-state', () => ({ oauthStateStore: { save: vi.fn(), consume: vi.fn() } }));
vi.mock('./meta-pages-pending', () => ({ metaPagesPendingStore: { save: vi.fn() } }));
vi.mock('./integration.repository', () => ({
  integrationRepository: { findById: vi.fn(), upsert: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    socialIntegration: { findMany: vi.fn(), count: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { integrationRepository } from './integration.repository';
import { integrationService } from './integration.service';
import { oauthStateStore } from './oauth-state';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const page = (internalId: string) => ({ internalId, name: internalId, accessToken: 't' });
const finish = (portalCustomerId = 'client-1') =>
  integrationService.completeConnect(
    'org-a',
    'facebook',
    { code: 'c', state: 's' },
    portalCustomerId
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(oauthStateStore.consume).mockResolvedValue({
    organizationId: 'org-a',
    providerIdentifier: 'facebook',
    codeVerifier: 'v',
    customerId: 'client-1',
    fromPortal: true,
  });
  db.organization.findUnique.mockResolvedValue({ maxChannels: 20 });
  db.socialIntegration.count.mockResolvedValue(1);
  db.socialIntegration.findMany.mockResolvedValue([]);
  vi.mocked(integrationRepository.upsert).mockImplementation(
    async (row) => ({ id: row.internalId, ...row }) as never
  );
});

describe('a channel connection started by a client', () => {
  it('reconnects only a channel of that client', async () => {
    vi.mocked(integrationRepository.findById).mockResolvedValue({
      providerIdentifier: 'facebook',
      customerId: 'client-2',
    } as never);
    const start = (customerId: string) =>
      integrationService.getConnectUrl('org-a', 'facebook', 'channel-1', customerId, {
        fromPortal: true,
      });
    await expect(start('client-1')).rejects.toMatchObject({ status: 404 });
    await expect(start('client-2')).resolves.toEqual({ url: 'https://example.com/oauth' });
  });

  it('cannot be finished by another client', async () => {
    authenticate.mockResolvedValue([page('p1')]);
    await expect(finish('client-2')).rejects.toMatchObject({ status: 400 });
    expect(integrationRepository.upsert).not.toHaveBeenCalled();
  });

  it('leaves channels alone that the agency manages elsewhere or paused', async () => {
    authenticate.mockResolvedValue([
      page('new'),
      page('own'),
      page('other'),
      page('none'),
      page('off'),
    ]);
    db.socialIntegration.findMany.mockResolvedValueOnce([
      { internalId: 'own', customerId: 'client-1', disabled: false },
      { internalId: 'other', customerId: 'client-2', disabled: false },
      { internalId: 'none', customerId: null, disabled: false },
      { internalId: 'off', customerId: 'client-1', disabled: true },
    ]);
    const { integrations } = await finish();
    expect(integrations.map((row) => row.id)).toEqual(['new', 'own']);
    expect(integrations.every((row) => row.customerId === 'client-1')).toBe(true);
  });

  it('says so when the only account is already managed by the agency', async () => {
    authenticate.mockResolvedValue([page('other')]);
    db.socialIntegration.findMany.mockResolvedValueOnce([
      { internalId: 'other', customerId: 'client-2', disabled: false },
    ]);
    await expect(finish()).rejects.toThrow(/Your agency manages this account/);
    expect(integrationRepository.upsert).not.toHaveBeenCalled();
  });
});
