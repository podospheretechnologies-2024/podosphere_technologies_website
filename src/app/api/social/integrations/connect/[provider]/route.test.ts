import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const cookie = vi.hoisted(() => ({ podo_impersonate: undefined as string | undefined }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'podo_impersonate' && cookie.podo_impersonate
        ? { value: cookie.podo_impersonate }
        : undefined,
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: { findMany: async () => [] },
    socialCustomer: { findFirst: vi.fn() },
    user: { findUnique: vi.fn() },
  },
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/shared/server/portal-session', () => ({
  getPortalSessionOrNull: vi.fn(),
  requirePortalSessionReady: vi.fn(),
}));
vi.mock('@/modules/social/server/portal/portal-tabs.service', () => ({
  portalTabsService: { requireLevel: vi.fn(), requireConnectNew: vi.fn() },
}));
const getConnectUrl = vi.fn();
vi.mock('@/modules/social/server/integrations/integration.service', () => ({
  integrationService: { getConnectUrl: (...args: unknown[]) => getConnectUrl(...args) },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { portalTabsService } from '@/modules/social/server/portal/portal-tabs.service';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { getPortalSessionOrNull, requirePortalSessionReady } from '@/shared/server/portal-session';
import { GET } from './route';

const call = (query = '') =>
  GET(
    new NextRequest(`https://social.example.com/api/social/integrations/connect/facebook${query}`),
    {
      params: Promise.resolve({ provider: 'facebook' }),
    }
  );

function signIn(role: 'ADMIN' | 'MEMBER' | null) {
  const user = role && {
    id: 'u1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  };
  vi.mocked(getCurrentUser).mockResolvedValue(user as never);
}

function openPortal(extra: object | null = {}) {
  const session = extra && {
    approverId: 'p1',
    organizationId: 'org-a',
    customerId: 'client-1',
    mustChangePassword: false,
    ...extra,
  };
  vi.mocked(getPortalSessionOrNull).mockResolvedValue(session as never);
  vi.mocked(requirePortalSessionReady).mockResolvedValue(session as never);
}

describe('GET /api/social/integrations/connect/[provider]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getConnectUrl.mockResolvedValue({ url: 'https://example.com/oauth' });
    vi.mocked(portalTabsService.requireLevel).mockResolvedValue(undefined);
    vi.mocked(prisma.socialCustomer.findFirst).mockResolvedValue({ id: 'client-1' } as never);
    signIn(null);
    openPortal(null);
  });

  it('starts a client’s connection for their own record only', async () => {
    openPortal();
    expect((await call('?portal=1&refresh=channel-1&client=client-2')).status).toBe(200);
    expect(portalTabsService.requireLevel).toHaveBeenCalledWith(
      'org-a',
      'client-1',
      'channels',
      'act'
    );
    expect(getConnectUrl).toHaveBeenCalledWith('org-a', 'facebook', 'channel-1', 'client-1', {
      fromPortal: true,
      startedBy: 'portal:p1',
    });
    // Reconnecting an own channel does not need the "new accounts" switch.
    expect(portalTabsService.requireConnectNew).not.toHaveBeenCalled();
  });

  it('refuses a client whose Channels tab is hidden or view only', async () => {
    openPortal();
    vi.mocked(portalTabsService.requireLevel).mockRejectedValue(new HttpError(403, 'only view'));
    expect((await call('?portal=1')).status).toBe(403);
    expect(getConnectUrl).not.toHaveBeenCalled();
  });

  it('adds a new account only when the agency switched that on', async () => {
    openPortal();
    vi.mocked(portalTabsService.requireConnectNew).mockRejectedValueOnce(new HttpError(403, 'ask'));
    expect((await call('?portal=1')).status).toBe(403);
    expect(portalTabsService.requireConnectNew).toHaveBeenCalledWith('org-a', 'client-1');
    expect(getConnectUrl).not.toHaveBeenCalled();
    expect((await call('?portal=1')).status).toBe(200);
  });

  it('refuses a visitor who is not signed in, and a team member', async () => {
    expect((await call('?portal=1')).status).toBe(401);
    signIn('MEMBER');
    expect((await call()).status).toBe(403);
    expect(getConnectUrl).not.toHaveBeenCalled();
  });

  it('keeps working for a team admin', async () => {
    signIn('ADMIN');
    expect((await call()).status).toBe(200);
    expect(getConnectUrl).toHaveBeenCalledWith('org-a', 'facebook', undefined, undefined, {
      startedBy: 'user:u1',
    });
  });

  it('connects into the workspace on screen during "login as owner"', async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({
      id: 'operator',
      role: 'OWNER',
      isPlatformAdmin: true,
      organization: { id: 'org-operator' },
    } as never);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'owner-b',
      role: 'OWNER',
      isPlatformAdmin: false,
      organization: { id: 'org-b' },
    } as never);
    cookie.podo_impersonate = 'owner-b';
    try {
      expect((await call()).status).toBe(200);
    } finally {
      cookie.podo_impersonate = undefined;
    }
    expect(getConnectUrl).toHaveBeenCalledWith('org-b', 'facebook', undefined, undefined, {
      startedBy: 'user:owner-b',
    });
  });

  it('treats staff who preview a portal as the team, for that client', async () => {
    openPortal({ agencyPreview: true });
    signIn('ADMIN');
    expect((await call('?portal=1')).status).toBe(200);
    expect(getConnectUrl).toHaveBeenCalledWith('org-a', 'facebook', undefined, 'client-1', {
      startedBy: 'user:u1',
    });
    signIn('MEMBER');
    expect((await call('?portal=1')).status).toBe(403);
  });
});
