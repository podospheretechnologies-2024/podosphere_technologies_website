import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'http://localhost:4000' }),
}));
vi.mock('@/shared/server/mailer', () => ({
  sendNotificationEmail: vi.fn().mockResolvedValue({ ok: true, id: '1' }),
}));
vi.mock('../approvals/approval.service', () => ({
  approvalService: {
    generateMagicLink: vi.fn(async (id: string) => `http://localhost:4000/magic?token=${id}`),
  },
}));
vi.mock('../whatsapp/agency-whatsapp.service', () => ({
  agencyWhatsAppService: { sendApprovalAlert: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    count: vi.fn().mockResolvedValue(0),
  });
  return {
    prisma: {
      clientApprover: model(),
      socialCustomer: model(),
      socialPost: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { sendNotificationEmail } from '@/shared/server/mailer';
import { agencyWhatsAppService } from '../whatsapp/agency-whatsapp.service';
import { portalApprovalAlertService } from './portal-approval-alert.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

function whereOf(fn: ReturnType<typeof vi.fn>) {
  return (fn.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
}

describe('portal approval alert tenant isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.clientApprover.findMany.mockResolvedValue([]);
  });

  it('loads approvers and waiting posts only for the given org + client', async () => {
    db.clientApprover.findMany.mockResolvedValue([
      { id: 'a', email: 'a@client.test', phone: '919999999999', passwordHash: 'hash' },
      { id: 'b', email: 'b@client.test', phone: '98888 88888', passwordHash: null },
    ]);
    db.socialCustomer.findFirst.mockResolvedValueOnce({ name: 'Client A' });
    db.socialPost.count.mockResolvedValueOnce(2);

    await portalApprovalAlertService.notifyClientApprovalNeeded('org-a', 'client-a');

    expect(whereOf(db.clientApprover.findMany)).toEqual({
      organizationId: 'org-a',
      customerId: 'client-a',
      disabledAt: null,
    });
    expect(whereOf(db.socialPost.count)).toMatchObject({
      organizationId: 'org-a',
      customerId: 'client-a',
      approvalStep: 'CLIENT',
    });
    // Each approver gets their own mail: only the one without a password gets a sign-in link.
    expect(sendNotificationEmail).toHaveBeenCalledTimes(2);
    expect(sendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'a@client.test',
        actionUrl: 'http://localhost:4000/portal/content',
      })
    );
    expect(sendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'b@client.test',
        actionUrl: 'http://localhost:4000/magic?token=b',
      })
    );
    expect(agencyWhatsAppService.sendApprovalAlert).toHaveBeenCalledWith('org-a', 'client-a', [
      { to: '919999999999' },
      { to: '919888888888', buttonUrlParam: 'magic?token=b' },
    ]);
  });

  it('does nothing when the client has no portal logins', async () => {
    await portalApprovalAlertService.notifyClientApprovalNeeded('org-a', 'client-b');
    expect(sendNotificationEmail).not.toHaveBeenCalled();
    expect(agencyWhatsAppService.sendApprovalAlert).toHaveBeenCalledWith('org-a', 'client-b', []);
  });

  it.each([false, true])(
    'never asks for an approval in the email about a document, as the client may only be able to read it (new version: %s)',
    async (newVersion) => {
      db.clientApprover.findMany.mockResolvedValue([
        { id: 'a', email: 'a@client.test', phone: null, passwordHash: 'hash' },
      ]);
      db.socialCustomer.findFirst.mockResolvedValueOnce({ name: 'Client A' });
      await portalApprovalAlertService.emailDocument('org-a', 'client-a', {
        id: 'doc-1',
        title: 'January plan',
        newVersion,
      });
      const mail = vi.mocked(sendNotificationEmail).mock.calls[0]![0];
      expect(mail.body).toContain('"January plan" for Client A is ready for you to check.');
      expect(JSON.stringify(mail)).not.toMatch(/approv/i);
    }
  );
});
