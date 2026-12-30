import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('@/shared/server/mailer', () => ({ sendNotificationEmail: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    user: { findMany: vi.fn() },
    socialClientMember: { findMany: vi.fn() },
    socialPost: { findFirst: vi.fn() },
    socialNotification: {
      create: vi.fn(async ({ data }: { data: object }) => ({
        id: 'n1',
        readAt: null,
        createdAt: new Date(),
        ...data,
      })),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
    },
    socialNotificationRead: { createMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { sendNotificationEmail } from '@/shared/server/mailer';
import { notificationService } from './notification.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const mail = vi.mocked(sendNotificationEmail);
const ALL = { requests: 'all', chats: 'all', clients: 'all' } as const;
const reader = { id: 'user-1', createdAt: new Date('2026-06-01T00:00:00Z') };
const member = (userId: string, ...permissions: string[]) => ({
  userId,
  permissions,
  user: { email: `${userId}@agency.test` },
});

beforeEach(() => {
  vi.clearAllMocks();
  db.user!.findMany!.mockResolvedValue([{ email: 'owner@agency.test' }]);
  db.socialClientMember!.findMany!.mockResolvedValue([
    member('drafter', 'view', 'draft'),
    member('publisher', 'publish'),
    member('approver', 'approve'),
    member('inbox', 'view', 'inbox', 'reports'),
  ]);
  db.socialPost!.findFirst!.mockResolvedValue({
    content: 'Monsoon offers\nare live',
    publishDate: new Date('2027-01-10T04:30:00Z'),
    customer: { name: 'Aroma' },
    organization: { timeZone: 'Asia/Kolkata' },
  });
  db.socialNotification!.findFirst!.mockResolvedValue(null);
});

const TEAM = ['drafter@agency.test', 'publisher@agency.test', 'approver@agency.test'];
const rejected = {
  customerId: 'client-a',
  customerName: 'Aroma',
  decision: 'rejected' as const,
  reason: 'Other photo',
  group: 'group-1',
};

const failed = {
  customerId: 'client-a' as string | null,
  group: 'group-1',
  platform: 'instagram',
  message: 'No image',
  underLivePost: false,
};

const changedDocument = {
  customerId: 'client-a',
  customerName: 'Aroma',
  title: 'January plan',
  approved: false,
  note: 'Page 2',
};

describe('emails to the team behind the posts', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['a client decision', () => notificationService.clientDecided('org-a', rejected)],
    [
      'a client decision on a document',
      () => notificationService.clientDecidedDocument('org-a', changedDocument),
    ],
    [
      'several approvals',
      () =>
        notificationService.clientApprovedMany('org-a', {
          customerId: 'client-a',
          customerName: 'Aroma',
          approved: 3,
        }),
    ],
    ['a failed post', () => notificationService.postFailed('org-a', failed)],
    [
      'approval needed',
      () => notificationService.approvalNeeded('org-a', 'client-a', 'group-1', 'INTERNAL'),
    ],
    [
      'a post that was held back',
      () =>
        notificationService.publishHeld('org-a', {
          customerId: 'client-a',
          customerName: 'Aroma',
          group: 'group-1',
          reason: 'not_approved',
        }),
    ],
  ])('%s: owners, admins and members with a post right on that client', async (_name, notify) => {
    await notify();
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail.mock.calls[0]![0].to).toEqual(['owner@agency.test', ...TEAM]);
    expect(db.socialClientMember!.findMany!.mock.calls[0]![0].where).toEqual({
      organizationId: 'org-a',
      customerId: 'client-a',
      user: { organizationId: 'org-a', deletedAt: null, role: 'MEMBER' },
    });
  });

  it('a client note goes to those members only, once until someone read it', async () => {
    const note = { customerId: 'client-a', customerName: 'Aroma', group: 'group-1' };
    await notificationService.clientNote('org-a', note);
    expect(mail.mock.calls.map(([sent]) => sent.to)).toEqual([TEAM]);
    db.socialNotification!.findFirst!.mockResolvedValue({ id: 'n1' });
    await notificationService.clientNote('org-a', note);
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it('skips the member who did it', async () => {
    await notificationService.approvalNeeded('org-a', 'client-a', 'group-1', 'CLIENT', 'approver');
    expect(mail.mock.calls[0]![0].to).toEqual([
      'owner@agency.test',
      'drafter@agency.test',
      'publisher@agency.test',
    ]);
  });

  it('stays with owners and admins for other alerts, and without a client', async () => {
    await notificationService.create({
      organizationId: 'org-a',
      customerId: 'client-a',
      type: 'new_lead',
      content: 'New lead from Meta.',
    });
    await notificationService.postFailed('org-a', { ...failed, customerId: null });
    expect(db.socialClientMember!.findMany).not.toHaveBeenCalled();
    expect(mail.mock.calls.map(([sent]) => sent.to)).toEqual([
      ['owner@agency.test'],
      ['owner@agency.test'],
    ]);
  });
});

describe('what an alert says and opens', () => {
  const created = () => db.socialNotification!.create!.mock.calls[0]![0].data;

  it('the post by name, and opens the post itself, in the app and in the email', async () => {
    await notificationService.clientDecided('org-a', rejected);
    expect(created()).toMatchObject({
      content:
        'Aroma asked for a change to "Monsoon offers are live" (Sun 10 Jan, 10:00 am): Other photo',
      link: '/dashboard/social/calendar?post=group-1&client=client-a',
    });
    expect(mail.mock.calls[0]![0].actionUrl).toBe(
      'https://social.example.com/dashboard/social/calendar?post=group-1&client=client-a'
    );
    // A post shared with another client: only this client's text.
    expect(db.socialPost!.findFirst!.mock.calls[0]![0].where).toMatchObject({
      organizationId: 'org-a',
      customerId: 'client-a',
      group: 'group-1',
    });
  });

  it('the document and the note, and the documents of that client', async () => {
    await notificationService.clientDecidedDocument('org-a', changedDocument);
    expect(created()).toMatchObject({
      type: 'client_decided',
      content: 'Aroma asked for a change in the document "January plan". Note: Page 2',
      // Names the client, so a member of another client never sees it in the bell.
      link: '/dashboard/social/calendar?documents=open&client=client-a',
    });
    expect(mail.mock.calls[0]![0].actionUrl).toBe(
      'https://social.example.com/dashboard/social/calendar?documents=open&client=client-a'
    );
  });
});

describe('read per person', () => {
  const row = (extra: object = {}) => ({
    id: 'n1',
    type: 'post_failed',
    content: 'x',
    link: null,
    readAt: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    reads: [],
    ...extra,
  });
  const readAt = new Date('2026-12-02T00:00:00Z');

  it('lists an alert as read by this person, by everyone before, or from before they joined', async () => {
    db.socialNotification!.findMany!.mockResolvedValue([
      row(),
      row({ reads: [{ readAt }] }),
      row({ readAt }),
      row({ createdAt: new Date('2026-01-01T00:00:00Z') }),
    ]);
    db.socialNotification!.count!.mockResolvedValue(1);
    const { items, unreadCount } = await notificationService.list('org-a', ALL, reader);
    expect(items.map((item) => item.readAt !== null)).toEqual([false, true, true, true]);
    expect(unreadCount).toBe(1);
    expect(db.socialNotification!.findMany!.mock.calls[0]![0].include.reads.where).toEqual({
      userId: 'user-1',
    });
    expect(db.socialNotification!.count!.mock.calls[0]![0].where).toEqual({
      organizationId: 'org-a',
      deletedAt: null,
      readAt: null,
      createdAt: { gte: reader.createdAt },
      reads: { none: { userId: 'user-1' } },
      AND: [{ OR: [{ recipientUserId: null }, { recipientUserId: 'user-1' }] }, {}],
    });
  });

  it('marks one alert for this person only', async () => {
    db.socialNotification!.findFirst!.mockResolvedValue(row());
    const dto = await notificationService.markRead('org-a', ALL, reader, 'n1');
    expect(dto?.readAt).toBeTruthy();
    expect(db.socialNotificationRead!.createMany!.mock.calls[0]![0]).toMatchObject({
      data: [{ notificationId: 'n1', userId: 'user-1' }],
      skipDuplicates: true,
    });
  });

  it('marks nothing for an alert of another client or one already read', async () => {
    db.socialNotification!.findFirst!.mockResolvedValue(null);
    expect(await notificationService.markRead('org-a', ALL, reader, 'n1')).toBeNull();
    db.socialNotification!.findFirst!.mockResolvedValue(row({ readAt }));
    await notificationService.markRead('org-a', ALL, reader, 'n1');
    expect(db.socialNotificationRead!.createMany).not.toHaveBeenCalled();
  });

  it('marks everything this person has not read, in batches', async () => {
    const many = Array.from({ length: 1500 }, (_, index) => ({ id: `n${index}` }));
    db.socialNotification!.findMany!.mockResolvedValue(many);
    expect(await notificationService.markAllRead('org-a', ALL, reader)).toEqual({ updated: 1500 });
    expect(
      db.socialNotificationRead!.createMany!.mock.calls.map(([args]) => args.data.length)
    ).toEqual([1000, 500]);
  });
});
