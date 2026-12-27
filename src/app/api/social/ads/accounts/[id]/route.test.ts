import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ role: 'MEMBER', permissions: [] as string[] }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'podo_client' ? { value: 'client-a' } : undefined),
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: {
      findMany: async () => [{ customerId: 'client-a', permissions: session.permissions }],
    },
  },
}));
vi.mock('@/modules/auth/server/session', () => ({
  getCurrentUser: async () => ({
    id: 'user-1',
    role: session.role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  }),
}));
vi.mock('@/shared/server/current-organization', () => ({
  getCurrentOrganization: async () => ({ id: 'org-a' }),
}));
vi.mock('@/modules/social/server/ads/ads.service', () => ({
  adsService: { overview: vi.fn() },
}));

import { adsService } from '@/modules/social/server/ads/ads.service';
import { GET } from './route';

const run = () =>
  GET(new NextRequest('https://social.example.com/api/social/ads/accounts/act_1'), {
    params: Promise.resolve({ id: 'act_1' }),
  });

describe('GET /api/social/ads/accounts/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.role = 'MEMBER';
    vi.mocked(adsService.overview).mockResolvedValue({
      totals: { leads: 1 },
      leads: [{ id: 'lead-1' }],
    } as never);
  });

  it('refuses a member without the "View ads" right', async () => {
    session.permissions = ['view', 'draft', 'leads'];
    expect((await run()).status).toBe(404);
    expect(adsService.overview).not.toHaveBeenCalled();
  });

  it('gives a member with only "View ads" the numbers without the people', async () => {
    session.permissions = ['ads_view'];
    expect(await (await run()).json()).toEqual({ totals: { leads: 1 }, leads: [] });
  });

  it('adds the people behind the leads for the "Leads" right and for admins', async () => {
    session.permissions = ['ads_view', 'leads'];
    expect((await (await run()).json()).leads).toHaveLength(1);
    session.role = 'ADMIN';
    expect((await (await run()).json()).leads).toHaveLength(1);
  });
});
