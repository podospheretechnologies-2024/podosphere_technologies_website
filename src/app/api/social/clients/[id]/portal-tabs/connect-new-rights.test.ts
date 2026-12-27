import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  socialCustomer: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  socialClientMember: { findMany: vi.fn() },
}));
const user = vi.hoisted(() => ({ id: 'user-1', role: 'MEMBER', organization: { id: 'org-1' } }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: async () => user }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => {
  const none = { count: async () => 0 };
  return {
    prisma: {
      ...db,
      socialIntegration: none,
      adAccount: none,
      socialGoogleAdsAccount: none,
      socialShopifyStore: none,
      socialWhatsAppConnection: none,
    },
  };
});

import { POST as copy } from './copy/route';
import { PATCH } from './route';

const call = (route: typeof PATCH | typeof copy, method: string, body: object) =>
  route(new Request('http://localhost/x', { method, body: JSON.stringify(body) }) as never, {
    params: Promise.resolve({ id: 'client-a' }),
  });
const written = () =>
  db.socialCustomer.updateMany.mock.calls.map(([args]) => [
    args.where.id.in,
    args.data.portalTabs.connectNewChannels === true,
  ]);

/** A member who may approve on both clients. */
describe('"Client may connect new accounts"', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    user.role = 'MEMBER';
    db.socialClientMember.findMany.mockResolvedValue([
      { customerId: 'client-a', permissions: ['approve'] },
      { customerId: 'client-b', permissions: ['approve'] },
      { customerId: 'client-c', permissions: ['approve'] },
    ]);
    db.socialCustomer.findFirst.mockResolvedValue({
      id: 'client-a',
      portalTabs: { tabs: { channels: 'act' }, connectNewChannels: true },
    });
    db.socialCustomer.findMany.mockResolvedValue([]);
    db.socialCustomer.updateMany.mockResolvedValue({ count: 1 });
  });

  it('is switched by owners and admins only; members keep the other settings', async () => {
    expect((await call(PATCH, 'PATCH', { connectNewChannels: true })).status).toBe(403);
    expect((await call(PATCH, 'PATCH', { connectNewChannels: false })).status).toBe(403);
    expect(db.socialCustomer.update).not.toHaveBeenCalled();
    expect((await call(PATCH, 'PATCH', { adSpendVisible: false })).status).toBe(200);

    user.role = 'ADMIN';
    expect((await call(PATCH, 'PATCH', { connectNewChannels: true })).status).toBe(200);
  });

  it('stays as it is on the other clients when a member copies the settings', async () => {
    // First question: who shares leads. Second: who may connect.
    db.socialCustomer.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'client-c' }]);
    const res = await call(copy, 'POST', { targetClientIds: ['client-b', 'client-c'] });
    expect(await res.json()).toEqual({ updated: 2 });
    expect(written()).toEqual([
      [['client-b'], false],
      [['client-c'], true],
    ]);
  });

  it('is copied when an admin copies the settings', async () => {
    user.role = 'ADMIN';
    await call(copy, 'POST', { targetClientIds: ['client-b', 'client-c'] });
    expect(written()).toEqual([[['client-b', 'client-c'], true]]);
  });
});
