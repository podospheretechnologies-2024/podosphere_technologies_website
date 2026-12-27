import { beforeEach, describe, expect, it, vi } from 'vitest';

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'podo_impersonate' && cookie.value ? { value: cookie.value } : undefined,
  }),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: async () => ({ id: 'owner-b', role: 'OWNER', organization: { id: 'org-b' } }),
    },
  },
}));
vi.mock('@/modules/social/server/webhooks/webhook.service', () => ({
  webhookService: { list: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/modules/social/server/api-clients/api-client.service', () => ({
  apiClientService: { list: vi.fn().mockResolvedValue([]) },
  SELECTABLE_API_PERMISSIONS: [],
}));
vi.mock('@/modules/social/server/billing/billing.service', () => ({
  billingService: {
    status: vi.fn().mockResolvedValue({}),
    createOrder: vi.fn(),
    createSubscription: vi.fn(),
  },
}));

import { GET as apiKeys } from '@/app/api/social/api-clients/route';
import { GET as billing, POST as pay } from '@/app/api/social/billing/route';
import { GET as webhooks } from '@/app/api/social/webhooks/route';
import { getCurrentUser } from '@/modules/auth/server/session';
import { apiClientService } from '@/modules/social/server/api-clients/api-client.service';
import { billingService } from '@/modules/social/server/billing/billing.service';
import { webhookService } from '@/modules/social/server/webhooks/webhook.service';
import { getCurrentOrganization } from './current-organization';

function signedIn(isPlatformAdmin: boolean) {
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'admin-a',
    role: 'OWNER',
    isPlatformAdmin,
    organization: { id: 'org-a' },
  } as never);
}

describe('the workspace of a request', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cookie.value = undefined;
  });

  it('is the own one', async () => {
    signedIn(true);
    expect(await getCurrentOrganization()).toEqual({ id: 'org-a' });
    cookie.value = 'owner-b';
    signedIn(false);
    expect(await getCurrentOrganization()).toEqual({ id: 'org-a' });
  });

  it('is the viewed one during "login as owner"', async () => {
    cookie.value = 'owner-b';
    signedIn(true);
    for (const route of [webhooks, apiKeys, billing]) expect((await route()).status).toBe(200);
    expect(webhookService.list).toHaveBeenCalledWith('org-b');
    expect(apiClientService.list).toHaveBeenCalledWith('org-b');
    expect(billingService.status).toHaveBeenCalledWith('org-b');
  });

  it('cannot be billed during "login as owner"', async () => {
    cookie.value = 'owner-b';
    signedIn(true);
    const body = JSON.stringify({ plan: 'pro' });
    expect((await pay(new Request('http://x', { method: 'POST', body }) as never)).status).toBe(
      403
    );
    expect(billingService.createOrder).not.toHaveBeenCalled();
    expect(billingService.createSubscription).not.toHaveBeenCalled();
  });

  it('needs a login', async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    await expect(getCurrentOrganization()).rejects.toMatchObject({ status: 401 });
  });
});
