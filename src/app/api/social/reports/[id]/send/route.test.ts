import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: {
      findMany: async () => [{ customerId: 'client-a', permissions: ['reports'] }],
    },
  },
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/reports/report.service', () => ({
  reportService: { send: vi.fn(), recipients: vi.fn() },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { reportService } from '@/modules/social/server/reports/report.service';
import { GET, POST } from './route';

const request = () => new NextRequest('https://social.example.com/api/social/reports/r1/send');
const ctx = { params: Promise.resolve({ id: 'r1' }) };

function signInAs(role: 'OWNER' | 'ADMIN' | 'MEMBER' | null) {
  const user = role && {
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  };
  vi.mocked(getCurrentUser).mockResolvedValue(user as never);
}

describe('/api/social/reports/[id]/send', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(reportService.send).mockResolvedValue({ id: 'r1' } as never);
    vi.mocked(reportService.recipients).mockResolvedValue({ emails: [] } as never);
  });

  it('refuses a member, even one who may see reports', async () => {
    signInAs('MEMBER');
    expect((await POST(request(), ctx)).status).toBe(403);
    expect((await GET(request(), ctx)).status).toBe(403);
    expect(reportService.send).not.toHaveBeenCalled();
    expect(reportService.recipients).not.toHaveBeenCalled();
  });

  it('refuses a signed-out request', async () => {
    signInAs(null);
    expect((await POST(request(), ctx)).status).toBe(401);
    expect(reportService.send).not.toHaveBeenCalled();
  });

  it.each(['OWNER', 'ADMIN'] as const)(
    'lets an %s send inside their own organization',
    async (role) => {
      signInAs(role);
      expect((await POST(request(), ctx)).status).toBe(200);
      expect(reportService.send).toHaveBeenCalledWith(
        { organizationId: 'org-a', customerIds: 'all' },
        'r1',
        'user-1'
      );
    }
  );
});
