import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const picked = vi.hoisted(() => ({
  client: undefined as string | undefined,
  rights: ['view', 'draft'],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (picked.client ? { value: picked.client } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/ai/claude.client', () => ({ isClaudeConfigured: () => false }));
vi.mock('@/shared/lib/prisma', () => {
  const prisma = {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (work: (tx: unknown) => unknown) => work(prisma)),
    socialClientMember: {
      findMany: async () => [{ customerId: 'client-a', permissions: picked.rights }],
    },
    socialCustomer: { findFirst: vi.fn() },
    socialIntegration: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      count: vi.fn(),
    },
    socialCompetitor: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(async ({ data }: { data: object }) => ({ id: 'c1', ...data })),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
  return { prisma };
});

import { getCurrentUser } from '@/modules/auth/server/session';
import { prisma } from '@/shared/lib/prisma';
import { GET as audience } from '../audience/route';
import {
  competitorHandle,
  competitorService,
} from '@/modules/social/server/analytics/competitor.service';
import { DELETE, PATCH, POST } from './route';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const queryRaw = db.$queryRaw as unknown as ReturnType<typeof vi.fn>;
const URL_BASE = 'https://social.example.com/api/social/analytics/competitors';
const add = (externalId = 'rival') =>
  POST(
    new NextRequest(URL_BASE, {
      method: 'POST',
      body: JSON.stringify({ name: ' Rival ', externalId, platform: 'instagram' }),
    })
  );
const assign = (customerId = 'client-a') =>
  PATCH(
    new NextRequest(URL_BASE, { method: 'PATCH', body: JSON.stringify({ id: 'c1', customerId }) })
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
    queryRaw.mockResolvedValue([{ id: 'client-a' }]);
    db.socialIntegration.count.mockResolvedValue(1);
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
    // Saved earlier with an @; the same account written in another way is still the same.
    db.socialCompetitor.findMany.mockResolvedValue([{ externalId: '@Rival' }]);
    expect((await add()).status).toBe(409);
    expect((await add('https://www.instagram.com/rival/?hl=en')).status).toBe(409);
    expect(db.socialCompetitor.create).not.toHaveBeenCalled();
    expect((await add(' @ ')).status).toBe(400);
  });

  it('checks and saves while the client row is locked', async () => {
    signInAs('OWNER', 'client-a');
    await add();
    const order = [queryRaw, db.socialCompetitor.findMany, db.socialCompetitor.create].map(
      (fn) => fn.mock.invocationCallOrder[0]
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(String(queryRaw.mock.calls[0][0])).toContain('FOR UPDATE');
  });

  it('lets an admin give an older competitor its client, once', async () => {
    signInAs('MEMBER', 'client-a');
    expect((await assign()).status).toBe(403);

    signInAs('OWNER');
    db.socialCompetitor.findFirst.mockResolvedValue({ platform: 'instagram', externalId: 'rival' });
    expect((await assign()).status).toBe(200);
    expect(db.socialCompetitor.findFirst.mock.calls[0][0].where).toEqual({
      id: 'c1',
      organizationId: 'org-a',
      customerId: null,
    });
    expect(db.socialCompetitor.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { customerId: 'client-a' },
    });

    db.socialCompetitor.findMany.mockResolvedValue([{ externalId: 'Rival' }]);
    expect((await assign()).status).toBe(409);
    queryRaw.mockResolvedValue([]);
    expect((await assign('client-of-another-workspace')).status).toBe(404);
    expect(db.socialCompetitor.update).toHaveBeenCalledTimes(1);
  });

  it('reads one handle from every way to write it', () => {
    for (const text of [
      'Rival.Shop',
      '@rival.shop',
      'instagram.com/rival.shop',
      'https://www.instagram.com/Rival.shop/?hl=en',
    ])
      expect(competitorHandle(text)).toBe('rival.shop');
  });

  it("looks up with the client's own channel, else with another working one of the workspace", async () => {
    const ready = {
      providerIdentifier: 'instagram',
      deletedAt: null,
      disabled: false,
      refreshNeeded: false,
      internalId: { not: '' },
      organizationId: 'org-a',
    };
    db.socialIntegration.findFirst.mockResolvedValueOnce({ id: 'own' });
    expect(await competitorService.syncChannel('org-a', 'client-a')).toEqual({ id: 'own' });
    db.socialIntegration.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'other' });
    expect(await competitorService.syncChannel('org-a', 'client-a')).toEqual({ id: 'other' });
    expect(db.socialIntegration.findFirst.mock.calls.map(([args]) => args.where)).toEqual([
      { ...ready, customerId: 'client-a' },
      { ...ready, customerId: 'client-a' },
      ready,
    ]);
  });

  it('tells the page when no channel can look up competitors', async () => {
    signInAs('OWNER', 'client-a');
    expect(await (await audience()).json()).toMatchObject({ canSyncCompetitors: true });
    db.socialIntegration.count.mockResolvedValue(0);
    expect(await (await audience()).json()).toMatchObject({ canSyncCompetitors: false });
  });

  it("lists and deletes only inside the user's clients", async () => {
    signInAs('MEMBER', 'client-a');
    await audience();
    await remove();
    const mine = { organizationId: 'org-a', customerId: { in: ['client-a'] } };
    expect(db.socialCompetitor.findMany.mock.calls[0][0].where).toEqual(mine);
    expect(db.socialCompetitor.deleteMany.mock.calls[0][0].where).toEqual({ ...mine, id: 'c1' });
  });

  it('is only shown to a member who may just look', async () => {
    signInAs('MEMBER', 'client-a');
    picked.rights = ['view'];
    expect((await add()).status).toBe(404);
    expect((await remove()).status).toBe(404);
    picked.rights = ['view', 'draft'];
    expect(db.socialCompetitor.create).not.toHaveBeenCalled();
    expect(db.socialCompetitor.deleteMany).not.toHaveBeenCalled();
  });

  it('shows older rows without a client to admins under All clients', async () => {
    signInAs('OWNER');
    await audience();
    expect(db.socialCompetitor.findMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-a',
    });
  });
});
