import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));

const store = new Map<string, { value: string; ttl: number }>();
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    get: vi.fn(async (key: string) => store.get(key)?.value ?? null),
    set: vi.fn(async (key: string, value: string, _ex: string, ttl: number) => {
      store.set(key, { value, ttl });
    }),
    // MULTI runs as one step: nothing can read the key between GET and DEL.
    multi: () => {
      let key = '';
      const chain = {
        get: (k: string) => ((key = k), chain),
        del: () => chain,
        exec: async () => {
          const value = store.get(key)?.value ?? null;
          const existed = store.delete(key);
          return [
            [null, value],
            [null, existed ? 1 : 0],
          ];
        },
      };
      return chain;
    },
  },
}));

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialOpsPortalLink: { findUnique: vi.fn() },
    socialApiClient: { findFirst: vi.fn() },
    user: { findFirst: vi.fn() },
    socialCustomer: { findFirst: vi.fn() },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { ssoService } from './sso.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

const ctx = { organizationId: 'org-a', apiClientId: 'key-1' };
const member = { id: 'user-1', role: 'MEMBER', isPlatformAdmin: false };
const link = { status: 'active', apiClientId: 'key-1', allowOwnerSso: false };

async function issueToken(customerId?: string) {
  const { url } = await ssoService.issue(ctx, { email: 'A@Example.com', customerId }, null);
  return new URL(url).searchParams.get('token')!;
}

describe('portal single sign-on', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.clear();
    db.socialOpsPortalLink.findUnique.mockResolvedValue(link);
    db.socialApiClient.findFirst.mockResolvedValue({ id: 'key-1' });
    db.user.findFirst.mockResolvedValue(member);
    db.socialCustomer.findFirst.mockResolvedValue({ id: 'client-1' });
  });

  it('stores only a hash, for 60 seconds, and works exactly once', async () => {
    const token = await issueToken();
    const [[key, entry]] = [...store];
    expect(key).not.toContain(token);
    expect(entry.ttl).toBe(60);

    await expect(ssoService.consume(token, null)).resolves.toEqual({
      userId: 'user-1',
      organizationId: 'org-a',
      customerId: null,
    });
    await expect(ssoService.consume(token, null)).resolves.toBeNull();
  });

  it('can be looked at for the confirmation page without being used up', async () => {
    db.user.findFirst.mockResolvedValue({ ...member, name: 'Asha', email: 'a@example.com' });
    const token = await issueToken();
    await expect(ssoService.peek(token)).resolves.toEqual({
      name: 'Asha',
      email: 'a@example.com',
    });
    await expect(ssoService.consume(token, null)).resolves.toBeTruthy();
    await expect(ssoService.peek(token)).resolves.toBeNull();
  });

  it('lets only one of two simultaneous uses in', async () => {
    const token = await issueToken();
    const results = await Promise.all([
      ssoService.consume(token, null),
      ssoService.consume(token, null),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('looks the user up inside the key’s organization only', async () => {
    db.user.findFirst.mockResolvedValue(null);
    await expect(issueToken()).rejects.toMatchObject({ status: 404 });
    expect(db.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: 'a@example.com', organizationId: 'org-a', deletedAt: null },
      })
    );
  });

  it('refuses platform admins, and owners when an admin connected the portal', async () => {
    db.user.findFirst.mockResolvedValue({ ...member, isPlatformAdmin: true });
    await expect(issueToken()).rejects.toMatchObject({ status: 403 });
    db.user.findFirst.mockResolvedValue({ ...member, role: 'OWNER' });
    await expect(issueToken()).rejects.toMatchObject({ status: 403 });
    db.socialOpsPortalLink.findUnique.mockResolvedValue({ ...link, allowOwnerSso: true });
    await expect(issueToken()).resolves.toBeTruthy();
  });

  it('refuses a key that is not the connected portal’s', async () => {
    db.socialOpsPortalLink.findUnique.mockResolvedValue({ ...link, apiClientId: 'other' });
    await expect(issueToken()).rejects.toMatchObject({ status: 403 });
  });

  it('dies with the link: a token made before a disconnect does not sign in', async () => {
    const token = await issueToken();
    db.socialOpsPortalLink.findUnique.mockResolvedValue(null);
    await expect(ssoService.consume(token, null)).resolves.toBeNull();
  });

  it('selects the client only when the member may see it', async () => {
    const token = await issueToken('client-1');
    db.socialCustomer.findFirst.mockResolvedValue(null);
    await expect(ssoService.consume(token, null)).resolves.toMatchObject({ customerId: null });
    expect(db.socialCustomer.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ members: { some: { userId: 'user-1' } } }),
      })
    );
  });
});
