import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/server/portal-session', () => ({
  getPortalSessionOrNull: vi.fn(),
  requirePortalSessionReady: vi.fn(),
}));
vi.mock('@/modules/social/server/portal/portal-tabs.service', () => ({
  portalTabsService: { requireLevel: vi.fn(), requireConnectNew: vi.fn() },
}));
vi.mock('@/modules/social/server/integrations/integration.service', () => ({
  integrationService: { takeConnectState: vi.fn(), completeConnect: vi.fn() },
}));
vi.mock('@/modules/social/server/integrations/oauth-state', () => ({
  startedByUser: (id: string) => `user:${id}`,
  startedByClient: (session: { approverId: string }) => `portal:${session.approverId}`,
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { NoAccountsError } from '@/modules/social/server/integrations/core/provider.errors';
import { integrationService } from '@/modules/social/server/integrations/integration.service';
import { PortalConnectError } from '@/modules/social/server/integrations/portal-connect-error';
import { portalTabsService } from '@/modules/social/server/portal/portal-tabs.service';
import { getAccess } from '@/shared/server/access';
import { getPortalSessionOrNull, requirePortalSessionReady } from '@/shared/server/portal-session';
import { GET } from './route';

const session = { approverId: 'login-1', organizationId: 'org-a', customerId: 'client-1' };

/** Path and query of the page the visitor lands on. */
async function comeBack(query = 'code=c&state=s') {
  const response = await GET(
    new NextRequest(
      `https://social.example.com/api/social/integrations/callback/facebook?${query}`
    ),
    { params: Promise.resolve({ provider: 'facebook' }) }
  );
  const { pathname, searchParams } = new URL(response.headers.get('location')!);
  return { pathname, ...Object.fromEntries(searchParams) };
}

const startedInPortal = (value: object | null) =>
  vi.mocked(integrationService.takeConnectState).mockResolvedValue(value as never);

beforeEach(() => {
  vi.resetAllMocks();
  // One browser that is signed in as the team and as a client.
  vi.mocked(getCurrentUser).mockResolvedValue({ id: 'u1' } as never);
  vi.mocked(getAccess).mockResolvedValue({
    user: { id: 'u1' },
    organization: { id: 'org-a' },
  } as never);
  vi.mocked(getPortalSessionOrNull).mockResolvedValue(session as never);
  vi.mocked(requirePortalSessionReady).mockResolvedValue(session as never);
  vi.mocked(integrationService.completeConnect).mockResolvedValue({
    integrations: [{ name: 'My Page' }],
  } as never);
});

describe('coming back from the provider', () => {
  it('finishes a portal connection as the client, also next to a team login', async () => {
    startedInPortal({ fromPortal: true });
    expect(await comeBack()).toEqual({ pathname: '/portal/channels', connected: '1' });
    expect(vi.mocked(integrationService.completeConnect).mock.calls[0]![2]).toEqual({
      organizationId: 'org-a',
      customerId: 'client-1',
      startedBy: 'portal:login-1',
    });
    expect(portalTabsService.requireConnectNew).toHaveBeenCalledWith('org-a', 'client-1');
  });

  it('finishes a team connection as the team', async () => {
    startedInPortal({});
    expect(await comeBack()).toMatchObject({ connected: 'My Page' });
    expect(vi.mocked(integrationService.completeConnect).mock.calls[0]![2]).toEqual({
      organizationId: 'org-a',
      startedBy: 'user:u1',
    });
    expect(requirePortalSessionReady).not.toHaveBeenCalled();
  });

  it('finishes in the workspace on screen during "login as owner"', async () => {
    startedInPortal({});
    vi.mocked(getAccess).mockResolvedValue({
      user: { id: 'owner-b' },
      organization: { id: 'org-b' },
    } as never);
    await comeBack();
    expect(vi.mocked(integrationService.completeConnect).mock.calls[0]![2]).toEqual({
      organizationId: 'org-b',
      startedBy: 'user:owner-b',
    });
  });

  it('checks again that the client may add an account, but not for a reconnect', async () => {
    vi.mocked(portalTabsService.requireConnectNew).mockRejectedValue(
      new PortalConnectError(403, 'not_allowed')
    );
    startedInPortal({ fromPortal: true });
    expect(await comeBack()).toEqual({ pathname: '/portal/channels', error: 'not_allowed' });
    expect(integrationService.completeConnect).not.toHaveBeenCalled();
    startedInPortal({ fromPortal: true, refreshIntegrationId: 'channel-1' });
    expect(await comeBack()).toMatchObject({ connected: '1' });
  });

  it('asks the client to pick when several accounts came back', async () => {
    startedInPortal({ fromPortal: true });
    vi.mocked(integrationService.completeConnect).mockResolvedValue({
      integrations: [],
      pendingPages: true,
    } as never);
    expect(await comeBack()).toEqual({ pathname: '/portal/channels', pickPages: 'facebook' });
  });

  it('gives the client a known code instead of the error text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    startedInPortal({ fromPortal: true });
    vi.mocked(integrationService.completeConnect)
      .mockRejectedValueOnce(new NoAccountsError('facebook', 'No Page'))
      .mockRejectedValueOnce(new Error('secret detail'));
    expect(await comeBack()).toMatchObject({ error: 'no_account' });
    expect(await comeBack()).toMatchObject({ error: 'failed' });
    log.mockRestore();
  });

  it('sends a client without a valid state back to their portal', async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    startedInPortal(null);
    vi.mocked(integrationService.completeConnect).mockRejectedValue(
      new PortalConnectError(400, 'expired')
    );
    expect(await comeBack()).toEqual({ pathname: '/portal/channels', error: 'expired' });
  });
});
