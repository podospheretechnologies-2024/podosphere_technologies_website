import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: {
      findMany: async () => [
        { customerId: 'client-a', permissions: ['draft', 'publish', 'approve', 'inbox'] },
      ],
    },
  },
}));
vi.mock('@/modules/social/server/integrations/integration.repository', () => ({
  integrationRepository: { findById: async () => ({ id: 'ch-1', customerId: 'client-a' }) },
}));
vi.mock('@/modules/social/server/integrations/integration.service', () => ({
  integrationService: { setDisabled: vi.fn(), remove: vi.fn() },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { integrationService } from '@/modules/social/server/integrations/integration.service';
import { DELETE, PATCH } from './route';

const ctx = { params: Promise.resolve({ id: 'ch-1' }) };
const remove = () => DELETE(new Request('http://x') as never, ctx);
const disable = () =>
  PATCH(new Request('http://x', { method: 'PATCH', body: '{"disabled":true}' }) as never, ctx);

function signInAs(role: 'ADMIN' | 'MEMBER') {
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  } as never);
}

describe('removing or switching off a channel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('is refused to a member, whatever rights they hold', async () => {
    signInAs('MEMBER');
    expect((await remove()).status).toBe(403);
    expect((await disable()).status).toBe(403);
    expect(integrationService.remove).not.toHaveBeenCalled();
    expect(integrationService.setDisabled).not.toHaveBeenCalled();
  });

  it('works for an admin', async () => {
    signInAs('ADMIN');
    expect((await remove()).status).toBe(204);
    expect((await disable()).status).toBe(204);
    expect(integrationService.remove).toHaveBeenCalledWith('org-a', 'ch-1');
    expect(integrationService.setDisabled).toHaveBeenCalledWith('org-a', 'ch-1', true);
  });
});
