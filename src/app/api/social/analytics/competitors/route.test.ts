import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const picked = vi.hoisted(() => ({ client: undefined as string | undefined }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (picked.client ? { value: picked.client } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/ai/claude.client', () => ({ isClaudeConfigured: () => false }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: {
      findMany: async () => [{ customerId: 'client-a', permissions: ['view'] }],
    },
    socialCustomer: { findFirst: vi.fn() },
    socialIntegration: { findMany: vi.fn().mockResolvedValue([]) },
    socialCompetitor: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(async ({ data }: { data: object }) => ({ id: 'c1', ...data })),
      deleteMany: vi.fn(),
    },
  },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { prisma } from '@/shared/lib/prisma';
import { GET as audience } from '../audience/route';
import { DELETE, POST } from './route';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const URL_BASE = 'https://social.example.com/api/social/analytics/competitors';
const add = () =>
  POST(
    new NextRequest(URL_BASE, {
      method: 'POST',
      body: JSON.stringify({ name: ' Rival ', externalId: 'rival', platform: 'instagram' }),
    })
  );
const remove = () => DELETE(new NextRequest(`${URL_BASE}?id=c1`, { method: 'DELETE' }));

function signInAs(role: 'OWNER' | 'MEMBER', client?: string) {
  picked.client = client;
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  } as never);
}

describe('competitors belong to one client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.socialCustomer.findFirst.mockResolvedValue({ id: 'client-a', name: 'A' });
    db.socialCompetitor.findFirst.mockResolvedValue(null);
    db.socialCompetitor.findMany.mockResolvedValue([]);
    db.socialCompetitor.deleteMany.mockResolvedValue({ count: 1 });
  });

  it('saves the chosen client', async () => {
    signInAs('OWNER', 'client-a');
    expect((await add()).status).toBe(200);
    expect(db.socialCompetitor.create.mock.calls[0][0].data).toEqual({
      organizationId: 'org-a',
      customerId: 'client-a',
      name: 'Rival',
      externalId: 'rival',
      platform: 'instagram',
    });
  });

  it('asks for a client when none is chosen, and refuses the same one twice', async () => {
    signInAs('OWNER');
    expect((await add()).status).toBe(400);
    signInAs('OWNER', 'client-a');
    db.socialCompetitor.findFirst.mockResolvedValue({ id: 'c1' });
    expect((await add()).status).toBe(409);
    expect(db.socialCompetitor.create).not.toHaveBeenCalled();
  });

  it("lists and deletes only inside the user's clients", async () => {
    signInAs('MEMBER', 'client-a');
    await audience();
    await remove();
    const mine = { organizationId: 'org-a', customerId: { in: ['client-a'] } };
    expect(db.socialCompetitor.findMany.mock.calls[0][0].where).toEqual(mine);
    expect(db.socialCompetitor.deleteMany.mock.calls[0][0].where).toEqual({ ...mine, id: 'c1' });
  });

  it('shows older rows without a client to admins under All clients', async () => {
    signInAs('OWNER');
    await audience();
    expect(db.socialCompetitor.findMany.mock.calls[0][0].where).toEqual({ organizationId: 'org-a' });
  });
});
