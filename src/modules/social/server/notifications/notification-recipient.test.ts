import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('@/shared/server/mailer', () => ({ sendNotificationEmail: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialNotification: {
      create: vi.fn(async ({ data }: { data: object }) => ({ id: 'n', createdAt: new Date(), ...data })),
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async () => null),
      count: vi.fn(async () => 0),
    },
    socialNotificationRead: { createMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { notificationService } from './notification.service';

const db = vi.mocked(prisma.socialNotification);
const reader = { id: 'user-1', createdAt: new Date(0) };
const ADMIN = { requests: 'all', chats: 'all', clients: 'all' } as const;
const MEMBER = { requests: [], chats: ['client-a'], clients: ['client-a'] };
const forMe = { OR: [{ recipientUserId: null }, { recipientUserId: 'user-1' }] };
const adminOnlyHidden = { adminOnly: false };

beforeEach(() => vi.clearAllMocks());

it.each([
  ['an admin', ADMIN, false],
  ['a member', MEMBER, true],
])('%s never sees another person’s alert, in any call', async (_name, clients, hidesAdminOnly) => {
  await notificationService.list('org-a', clients, reader);
  await notificationService.markRead('org-a', clients, reader, 'n');
  await notificationService.markAllRead('org-a', clients, reader);
  const wheres = [db.findMany, db.count, db.findFirst].flatMap((call) =>
    vi.mocked(call).mock.calls.map(([args]) => args!.where!)
  );
  expect(wheres).toHaveLength(4);
  for (const where of wheres) {
    expect(where.AND).toContainEqual(forMe);
    expect((where.AND as object[]).some((part) => 'adminOnly' in part)).toBe(hidesAdminOnly);
    if (hidesAdminOnly) expect(where.AND).toContainEqual(adminOnlyHidden);
  }
});

it('saves whom an alert is for, and nothing of that on every other one', async () => {
  const alert = { organizationId: 'org-a', type: 'alert', content: 'x', email: false } as const;
  await notificationService.create({ ...alert, recipientUserId: 'user-2' });
  await notificationService.create({ ...alert, adminOnly: true });
  await notificationService.create(alert);
  const [forOne, forAdmins, forAll] = db.create.mock.calls.map(([args]) => args.data);
  expect(forOne).toMatchObject({ recipientUserId: 'user-2' });
  expect(forAdmins).toMatchObject({ adminOnly: true });
  expect(forAll).not.toHaveProperty('recipientUserId');
  expect(forAll).not.toHaveProperty('adminOnly');
});
