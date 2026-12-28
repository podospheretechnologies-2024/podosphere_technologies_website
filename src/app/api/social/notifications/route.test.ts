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
vi.mock('@/modules/social/server/notifications/notification.service', () => ({
  notificationService: { list: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn() },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import { notificationService } from '@/modules/social/server/notifications/notification.service';
import { PATCH as readOne } from './[id]/route';
import { GET, PATCH as readAll } from './route';

const request = () => new NextRequest('https://social.example.com/api/social/notifications');

function signIn(role: 'ADMIN' | 'MEMBER') {
  const user = { id: 'user-1', role, isPlatformAdmin: false, organization: { id: 'org-a' } };
  vi.mocked(getCurrentUser).mockResolvedValue(user as never);
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  session.memberships = [
    { customerId: 'client-a', permissions: ['view', 'draft', 'publish', 'approve', 'inbox'] },
    { customerId: 'client-b', permissions: ['draft'] },
  ];
  vi.mocked(notificationService.list).mockResolvedValue({ items: [], unreadCount: 0 });
  vi.mocked(notificationService.markAllRead).mockResolvedValue({ updated: 0 });
  vi.mocked(notificationService.markRead).mockResolvedValue(null);
});

it.each([
  [
    'MEMBER' as const,
    { requests: ['client-a'], chats: ['client-a'], clients: ['client-a', 'client-b'] },
  ],
  ['ADMIN' as const, { requests: 'all', chats: 'all', clients: 'all' }],
])('a %s reads and marks alerts as themselves, on their own clients', async (role, clients) => {
  const user = signIn(role);
  await GET(request());
  expect(notificationService.list).toHaveBeenCalledWith('org-a', clients, user, expect.anything());
  await readAll();
  expect(notificationService.markAllRead).toHaveBeenCalledWith('org-a', clients, user);
  const answer = await readOne(request(), { params: Promise.resolve({ id: 'n-9' }) });
  expect(notificationService.markRead).toHaveBeenCalledWith('org-a', clients, user, 'n-9');
  expect(answer.status).toBe(404);
});

describe('without a login', () => {
  it('nothing is told', async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    expect((await GET(request())).status).toBe(401);
  });
});
