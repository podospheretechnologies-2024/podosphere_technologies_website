import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queueAdd, member } = vi.hoisted(() => ({
  queueAdd: vi.fn(),
  member: { permissions: ['view'] as string[] },
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/analytics/analytics.queue', async (original) => ({
  ...(await original<object>()),
  getAnalyticsQueue: () => ({ add: queueAdd }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: {
      findMany: async () => [{ customerId: 'client-a', permissions: member.permissions }],
    },
    socialCompetitor: {
      create: vi.fn(async ({ data }: { data: object }) => ({ id: 'c1', ...data })),
      deleteMany: vi.fn(async () => ({ count: 1 })),
    },
  },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { prisma } from '@/shared/lib/prisma';
import { DELETE, POST } from './competitors/route';
import { POST as sync } from './sync/route';

const URL_BASE = 'https://social.example.com/api/social/analytics/competitors';
const add = () =>
  POST(
    new NextRequest(URL_BASE, {
      method: 'POST',
      body: JSON.stringify({ name: 'Rival', externalId: 'rival', platform: 'instagram' }),
    })
  );
const remove = () => DELETE(new NextRequest(`${URL_BASE}?id=c1`, { method: 'DELETE' }));

function signInAs(role: 'ADMIN' | 'MEMBER', permissions: string[] = []) {
  member.permissions = permissions;
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  } as never);
}

beforeEach(() => vi.clearAllMocks());

describe('competitors', () => {
  it('cannot be changed with the view right only', async () => {
    signInAs('MEMBER', ['view']);
    expect((await add()).status).toBe(403);
    expect((await remove()).status).toBe(403);
    expect(prisma.socialCompetitor.create).not.toHaveBeenCalled();
    expect(prisma.socialCompetitor.deleteMany).not.toHaveBeenCalled();
  });

  it('can be changed with the draft right', async () => {
    signInAs('MEMBER', ['draft']);
    expect((await add()).status).not.toBe(403);
    expect((await remove()).status).toBe(200);
  });
});

describe('sync now', () => {
  it('is for owners and admins', async () => {
    signInAs('MEMBER', ['publish', 'reports']);
    expect((await sync()).status).toBe(403);
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('syncs the own workspace only', async () => {
    signInAs('ADMIN');
    expect((await sync()).status).toBe(200);
    expect(queueAdd.mock.calls.map(([, data]) => data)).toEqual([
      { organizationId: 'org-a' },
      { organizationId: 'org-a' },
      { organizationId: 'org-a' },
    ]);
  });
});
