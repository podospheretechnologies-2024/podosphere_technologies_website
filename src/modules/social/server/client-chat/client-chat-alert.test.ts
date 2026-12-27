import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'http://localhost:4000/' }),
}));
vi.mock('@/shared/server/mailer', () => {
  const sendNotificationEmail = vi.fn();
  return { sendNotificationEmail, mailer: { isConfigured: vi.fn(), sendNotificationEmail } };
});
vi.mock('../approvals/approval.service', () => ({
  approvalService: {
    generateMagicLink: vi.fn(async (id: string) => `http://localhost:4000/magic?token=${id}`),
  },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    clientApprover: { findMany: vi.fn() },
    organization: { findUnique: vi.fn().mockResolvedValue({ name: 'Podosphere' }) },
    user: { findMany: vi.fn().mockResolvedValue([{ email: 'owner@agency.test' }]) },
    socialClientMember: { findMany: vi.fn().mockResolvedValue([]) },
    socialPost: { findFirst: vi.fn().mockResolvedValue(null) },
    socialClientMessageRead: { updateMany: vi.fn(), create: vi.fn() },
    socialNotification: {
      findFirst: vi.fn(),
      create: vi.fn(async ({ data }: { data: object }) => ({
        id: 'n1',
        readAt: null,
        createdAt: new Date(),
        ...data,
      })),
    },
  },
}));

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { mailer } from '@/shared/server/mailer';
import { notificationService } from '../notifications/notification.service';
import { clientChatAlertService } from './client-chat-alert.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const reads = db.socialClientMessageRead!;
const bells = db.socialNotification!;
const send = vi.mocked(mailer.sendNotificationEmail);
const TENANT = { organizationId: 'org-a', customerId: 'client-a' };
const duplicate = () =>
  new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(mailer.isConfigured).mockReturnValue(true);
  send.mockResolvedValue({ ok: true, id: '1' });
  db.clientApprover!.findMany!.mockResolvedValue([
    { id: 'apr-1', email: 'one@client.test', passwordHash: 'hash' },
  ]);
  reads.updateMany!.mockResolvedValue({ count: 1 });
  reads.create!.mockResolvedValue({});
  bells.findFirst!.mockResolvedValue(null);
});

describe('email to the client', () => {
  it('goes to the active logins of this client, without the message text', async () => {
    db.clientApprover!.findMany!.mockResolvedValue([
      { id: 'apr-1', email: 'one@client.test', passwordHash: 'hash' },
      { id: 'apr-2', email: 'two@client.test', passwordHash: null },
    ]);
    await clientChatAlertService.emailClient(TENANT, 'Aroma');
    expect(db.clientApprover!.findMany!.mock.calls[0]![0]).toMatchObject({
      where: { ...TENANT, disabledAt: null },
    });
    expect(send.mock.calls.map(([mail]) => [mail.to, mail.actionUrl])).toEqual([
      ['one@client.test', 'http://localhost:4000/portal/chat'],
      ['two@client.test', 'http://localhost:4000/magic?token=apr-2'],
    ]);
    expect(send.mock.calls[0]![0]).toMatchObject({
      subject: '[Client portal] New message from Podosphere',
    });
  });

  it('is claimed first, so one login gets at most one in 15 minutes', async () => {
    reads.updateMany!.mockResolvedValue({ count: 0 });
    reads.create!.mockRejectedValue(duplicate());
    await clientChatAlertService.emailClient(TENANT, 'Aroma');
    expect(send).not.toHaveBeenCalled();

    const { where, data } = reads.updateMany!.mock.calls[0]![0] as {
      where: { OR: [unknown, { lastEmailedAt: { lt: Date } }] };
      data: { lastEmailedAt: Date };
    };
    expect(where).toMatchObject({ ...TENANT, readerType: 'CLIENT', readerId: 'apr-1' });
    expect(data.lastEmailedAt.getTime() - where.OR[1].lastEmailedAt.lt.getTime()).toBe(900_000);
  });

  it('also reaches a login that never opened the chat', async () => {
    reads.updateMany!.mockResolvedValue({ count: 0 });
    await clientChatAlertService.emailClient(TENANT, 'Aroma');
    expect(reads.create!.mock.calls[0]![0]).toMatchObject({
      data: { ...TENANT, readerId: 'apr-1', lastReadAt: new Date(0) },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('lets the next message try again when the email failed', async () => {
    send.mockResolvedValue({ ok: false, error: 'down' });
    await clientChatAlertService.emailClient(TENANT, 'Aroma');
    expect(reads.updateMany!.mock.calls.at(-1)![0]).toMatchObject({
      where: { ...TENANT, readerId: 'apr-1' },
      data: { lastEmailedAt: null },
    });
  });

  it('does nothing when mail is not configured', async () => {
    vi.mocked(mailer.isConfigured).mockReturnValue(false);
    await clientChatAlertService.emailClient(TENANT, 'Aroma');
    expect(send).not.toHaveBeenCalled();
    expect(reads.updateMany).not.toHaveBeenCalled();
  });
});

describe('bell for the agency', () => {
  const alert = () => clientChatAlertService.alertAgency(TENANT, 'Aroma');

  it('makes one bell and one email for the first message', async () => {
    await alert();
    expect(bells.findFirst!.mock.calls[0]![0]).toMatchObject({
      where: {
        organizationId: 'org-a',
        type: 'client_message',
        link: '/dashboard/social/client-chat?chat=client-a',
      },
    });
    expect(bells.create!.mock.calls[0]![0]).toMatchObject({
      data: { organizationId: 'org-a', content: 'Aroma wrote in Chat.' },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('stays quiet while a recent bell is unread', async () => {
    bells.findFirst!.mockResolvedValue({ readAt: null, reads: [] });
    await alert();
    expect(bells.create).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['by one person', { readAt: null, reads: [{ userId: 'user-1' }] }],
    ['before reads were kept per person', { readAt: new Date(), reads: [] }],
  ])('rings again without an email when the recent bell was read %s', async (_when, bell) => {
    bells.findFirst!.mockResolvedValue(bell);
    await alert();
    expect(bells.create).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('bell for a client note on a post', () => {
  const alert = () =>
    notificationService.clientNote('org-a', {
      customerId: 'client-a',
      customerName: 'Aroma',
      group: 'group-12345',
    });

  it('is not mailed to owners and admins', async () => {
    await alert();
    expect(bells.create).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('is not repeated while the last one for this post is unread', async () => {
    await alert();
    const { link } = (bells.create!.mock.calls[0]![0] as { data: { link: string } }).data;
    expect(link).toBe('/dashboard/social/calendar?post=group-12345&client=client-a');
    bells.findFirst!.mockResolvedValue({ id: 'n1' });
    await alert();
    expect(bells.findFirst!.mock.calls.at(-1)![0]).toMatchObject({
      where: {
        organizationId: 'org-a',
        type: 'client_note',
        link,
        readAt: null,
        reads: { none: {} },
        deletedAt: null,
      },
    });
    expect(bells.create).toHaveBeenCalledTimes(1);
  });
});
