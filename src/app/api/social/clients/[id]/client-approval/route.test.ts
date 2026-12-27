import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  memberships: [] as { customerId: string; permissions: string[] }[],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { socialClientMember: { findMany: async () => session.memberships } },
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/posts/post.repository', () => ({ postRepository: {} }));
vi.mock('@/modules/social/server/customers/client-approval-settings.service', () => ({
  clientApprovalSettingsService: { get: vi.fn(), set: vi.fn() },
}));

import { CONTENT_MANAGER_PERMISSIONS } from '@/modules/auth/config/client-permissions';
import { getCurrentUser } from '@/modules/auth/server/session';
import { clientApprovalSettingsService as service } from '@/modules/social/server/customers/client-approval-settings.service';
import { GET, PUT } from './route';

const settings = { since: null, scheduled: 0, waiting: 0, activeLogins: 1 };

function signIn(role: 'OWNER' | 'ADMIN' | 'MEMBER', permissions: readonly string[] = []) {
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  } as never);
  session.memberships = [{ customerId: 'client-a', permissions: [...permissions] }];
}

const url = 'https://social.example.com/api/social/clients/client-a/client-approval';
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const read = async (id = 'client-a') => (await GET(new NextRequest(url), ctx(id))).status;
const change = async () =>
  (
    await PUT(
      new NextRequest(url, { method: 'PUT', body: JSON.stringify({ enabled: false }) }),
      ctx('client-a')
    )
  ).status;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(service.get).mockResolvedValue(settings);
  vi.mocked(service.set).mockResolvedValue(settings);
});

describe('the client approval switch', () => {
  it.each([
    ['full preset', CONTENT_MANAGER_PERMISSIONS],
    ['draft only', ['view', 'draft']],
  ])('a member (%s) can read it for their client, not change it', async (_name, permissions) => {
    signIn('MEMBER', permissions);
    expect(await read()).toBe(200);
    expect(service.get).toHaveBeenCalledWith('org-a', 'client-a');
    expect(await change()).toBe(403);
    expect(service.set).not.toHaveBeenCalled();
  });

  it('is not readable without a post right, or for another client', async () => {
    signIn('MEMBER', ['view', 'inbox', 'reports']);
    expect(await read()).toBe(404);
    signIn('MEMBER', CONTENT_MANAGER_PERMISSIONS);
    expect(await read('client-b')).toBe(404);
    expect(service.get).not.toHaveBeenCalled();
  });

  it('is read and changed by an admin', async () => {
    signIn('ADMIN');
    expect(await read()).toBe(200);
    expect(await change()).toBe(200);
  });
});
