import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const findUnique = vi.fn();
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialApiClient: {
      findUnique: (...args: unknown[]) => findUnique(...args),
      update: vi.fn().mockResolvedValue({}),
    },
    socialApiUsageLog: { create: vi.fn().mockResolvedValue({}) },
  },
}));
vi.mock('@/shared/lib/redis', () => ({
  redis: { incr: vi.fn().mockResolvedValue(2), expire: vi.fn() },
}));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));

import { withOpsKey } from './ops-portal.api';

const request = (authorization: string | null = 'Bearer ps_live_test') =>
  ({
    headers: new Headers(authorization ? { authorization } : {}),
    nextUrl: new URL('http://localhost/api/v1/ops/ping'),
  }) as unknown as NextRequest;

const key = (over: Record<string, unknown> = {}) => ({
  id: 'key-1',
  organizationId: 'org-a',
  customerId: null,
  status: 'active',
  permissions: ['ops:sync'],
  ipAllowlist: null,
  dailyLimit: 1000,
  ...over,
});

describe('/api/v1/ops/* key scoping', () => {
  const handler = vi.fn(async () => Response.json({ ok: true }));
  beforeEach(() => vi.clearAllMocks());

  it('passes an organization-wide ops:sync key, with the key’s organization', async () => {
    findUnique.mockResolvedValue(key());
    const response = await withOpsKey('ops:sync', request(), handler);
    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledWith({ organizationId: 'org-a', apiClientId: 'key-1' });
  });

  it('refuses a client-scoped key with 403', async () => {
    findUnique.mockResolvedValue(key({ customerId: 'client-1' }));
    const response = await withOpsKey('ops:sync', request(), handler);
    expect(response.status).toBe(403);
    expect(await response.json()).toHaveProperty('message');
    expect(handler).not.toHaveBeenCalled();
  });

  it('keeps ops:sync and sso:issue apart', async () => {
    findUnique.mockResolvedValue(key());
    expect((await withOpsKey('sso:issue', request(), handler)).status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses revoked and missing keys with 401', async () => {
    findUnique.mockResolvedValue(key({ status: 'revoked' }));
    expect((await withOpsKey('ops:sync', request(), handler)).status).toBe(401);
    expect((await withOpsKey('ops:sync', request(null), handler)).status).toBe(401);
  });
});
