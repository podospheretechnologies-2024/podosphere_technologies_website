import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
const member = vi.hoisted(() => ({ permissions: ['reports', 'approve', 'ads_view'] }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: {
      findMany: async () => [{ customerId: 'client-a', permissions: member.permissions }],
    },
  },
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/growth/growth-scope', () => ({
  growthClientFromScope: async (scope: { organizationId: string }) => ({
    scope,
    organizationId: scope.organizationId,
    customerId: 'client-a',
    customerName: 'Client A',
  }),
}));
vi.mock('@/modules/social/server/growth/growth-ai.service', () => ({
  generateGrowthReport: vi.fn(),
}));
vi.mock('@/modules/social/server/growth/records.service', () => ({
  growthReportsService: { send: vi.fn(), list: vi.fn() },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { growthReportsService } from '@/modules/social/server/growth/records.service';
import { GET as listReports } from '../../route';
import { POST } from './route';

const post = () =>
  POST(new NextRequest('https://social.example.com/api/social/growth/reports/r1/send'), {
    params: Promise.resolve({ id: 'r1' }),
  });

function signInAs(role: 'OWNER' | 'ADMIN' | 'MEMBER' | null) {
  const user = role && {
    id: 'user-1',
    role,
    name: 'Someone',
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  };
  vi.mocked(getCurrentUser).mockResolvedValue(user as never);
}

describe('/api/social/growth/reports/[id]/send', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(growthReportsService.send).mockResolvedValue({ id: 'r1', sentAt: 'now' });
    vi.mocked(growthReportsService.list).mockResolvedValue([]);
  });

  it('refuses a member, even one who may see reports and approve', async () => {
    signInAs('MEMBER');
    expect((await post()).status).toBe(403);
    expect(growthReportsService.send).not.toHaveBeenCalled();
    await expect((await listReports()).json()).resolves.toEqual({ reports: [], canSend: false });
  });

  it('lists the reports, which hold ad numbers, only with the "View ads" right', async () => {
    signInAs('MEMBER');
    member.permissions = ['reports', 'approve'];
    const response = await listReports();
    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain('View ads');
    expect(growthReportsService.list).not.toHaveBeenCalled();
  });

  it('refuses a signed-out request', async () => {
    signInAs(null);
    expect((await post()).status).toBe(401);
    expect(growthReportsService.send).not.toHaveBeenCalled();
  });

  it.each(['OWNER', 'ADMIN'] as const)('lets an %s send for the selected client', async (role) => {
    signInAs(role);
    expect((await post()).status).toBe(200);
    expect(growthReportsService.send).toHaveBeenCalledWith('org-a', 'client-a', 'r1', 'user-1');
    await expect((await listReports()).json()).resolves.toEqual({ reports: [], canSend: true });
  });
});
