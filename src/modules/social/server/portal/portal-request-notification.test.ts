import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('@/shared/server/mailer', () => ({ sendNotificationEmail: vi.fn() }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../ops-portal/portal-events.service', () => ({
  portalEvents: { portalRequestCreated: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const created = ({ data }: { data: object }) =>
    Promise.resolve({ id: 'row-1', reply: null, createdAt: now, updatedAt: now, ...data });
  return {
    prisma: {
      socialPortalRequest: { create: vi.fn(created) },
      socialCustomer: { findFirst: vi.fn().mockResolvedValue({ name: 'Example Client' }) },
      // An admin with an address, so an email would go out if one was asked for.
      user: { findMany: vi.fn().mockResolvedValue([{ email: 'admin@example.com' }]) },
      socialPost: { findFirst: vi.fn().mockResolvedValue(null) },
      socialNotification: {
        create: vi.fn(created),
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        count: vi.fn().mockResolvedValue(0),
      },
      socialNotificationRead: { createMany: vi.fn() },
      socialClientMember: { findMany: vi.fn().mockResolvedValue([]) },
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { sendNotificationEmail } from '@/shared/server/mailer';
import { clientChatLink, clientRequestsLink } from '../../config/notifications';
import { notificationService } from '../notifications/notification.service';
import { portalRequestsService } from './portal-requests.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const session = {
  approverId: 'apr-a',
  organizationId: 'org-a',
  customerId: 'client-a',
  mustChangePassword: false,
};

const send = {
  'Requests tab': () =>
    portalRequestsService.createForPortal(session, { type: 'change', title: 'New banner' }),
  Calendar: () =>
    portalRequestsService.createPostRequestForPortal(session, { title: 'New banner' }),
};

describe('a client request notifies the agency', () => {
  const fetchSpy = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchSpy);
  });

  it.each(Object.entries(send))('in the app only (%s)', async (_name, create) => {
    await create();
    expect(db.socialNotification.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        organizationId: 'org-a',
        type: 'client_request',
        content: 'Example Client sent a request: New banner',
        link: '/dashboard/social/clients?requests=client-a',
      },
    });
    expect(sendNotificationEmail).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each(Object.entries(send))('without failing the request (%s)', async (_name, create) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.socialNotification.create.mockRejectedValueOnce(new Error('database is away'));
    await expect(create()).resolves.toMatchObject({ id: 'row-1', title: 'New banner' });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('who sees a client request or chat notification', () => {
  beforeEach(() => vi.clearAllMocks());

  // May answer requests of client B, and chat with client C.
  const member = { requests: ['client-b'], chats: ['client-c'], clients: ['client-b', 'client-c'] };
  const reader = { id: 'user-1', createdAt: new Date('2026-01-01T00:00:00Z') };
  const onlyTheirs = {
    OR: [
      {
        type: { notIn: ['client_request', 'client_message'] },
        NOT: { type: 'budget_80', link: '/dashboard/social/ads' },
      },
      { type: 'client_request', link: { in: [clientRequestsLink('client-b')] } },
      { type: 'client_message', link: { in: [clientChatLink('client-c')] } },
    ],
    AND: [
      {
        OR: [
          { type: { in: ['client_request', 'client_message'] } },
          { link: { contains: 'client=client-b' } },
          { link: { contains: 'client=client-c' } },
        ],
      },
    ],
  };

  it('limits a member to their own clients when reading and marking as read', async () => {
    await notificationService.list('org-a', member, reader);
    await notificationService.markRead('org-a', member, reader, 'n-1');
    await notificationService.markAllRead('org-a', member, reader);
    const wheres = [
      ...db.socialNotification.findMany.mock.calls,
      ...db.socialNotification.count.mock.calls,
      ...db.socialNotification.findFirst.mock.calls,
    ].map(([args]) => args.where);
    // The list, its count, one alert, all alerts.
    expect(wheres).toHaveLength(4);
    for (const where of wheres) {
      expect(where).toMatchObject({ organizationId: 'org-a' });
      expect(where.AND).toContainEqual(onlyTheirs);
    }
  });

  it('names the client in the link of an alert, so its members can see it', async () => {
    await notificationService.postFailed('org-a', {
      customerId: 'client-b',
      group: 'group-1',
      platform: 'instagram',
      message: 'No image',
      underLivePost: false,
    });
    await notificationService.create({
      organizationId: 'org-a',
      customerId: 'client-b',
      type: 'sla_breached',
      content: 'Late',
      link: '/dashboard/social/inbox?thread=t1',
    });
    await notificationService.clientApprovedMany('org-a', {
      customerId: 'client-b',
      customerName: 'B',
      approved: 2,
    });
    await notificationService.publishHeld('org-a', {
      customerId: 'client-b',
      customerName: 'B',
      group: 'group-1',
      reason: 'not_approved',
    });
    await notificationService.budget80('org-a', 'AI spend is at 80%.');
    expect(db.socialNotification.create.mock.calls.map(([{ data }]) => data.link)).toEqual([
      '/dashboard/social/calendar?post=group-1&client=client-b',
      '/dashboard/social/inbox?thread=t1&client=client-b',
      '/dashboard/social/calendar?client=client-b',
      '/dashboard/social/calendar?post=group-1&client=client-b',
      '/dashboard/social/ads',
    ]);
  });

  it('shows every client to owners and admins', async () => {
    await notificationService.list(
      'org-a',
      { requests: 'all', chats: 'all', clients: 'all' },
      reader
    );
    expect(db.socialNotification.findMany.mock.calls[0]?.[0].where).toEqual({
      organizationId: 'org-a',
      deletedAt: null,
      AND: [{ OR: [{ recipientUserId: null }, { recipientUserId: 'user-1' }] }, {}],
    });
  });
});
