import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://app.test' }),
}));
vi.mock('@/shared/server/mailer', () => ({ mailer: { isConfigured: vi.fn(() => true) } }));
vi.mock('../portal/portal-approval-alert.service', () => ({
  portalApprovalAlertService: { emailApprovers: vi.fn().mockResolvedValue(true) },
}));
vi.mock('./whatsapp.service', () => ({
  whatsappService: {
    agencyTemplates: vi.fn().mockResolvedValue([]),
    templates: vi.fn().mockResolvedValue([]),
    send: vi.fn().mockResolvedValue({}),
    sendFromAgency: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    socialPost: { findMany: vi.fn() },
    socialWhatsAppAgencyNotify: {
      findUnique: vi.fn().mockResolvedValue({
        approvalTemplate: 'approval',
        approvalLanguage: 'en',
      }),
    },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { portalApprovalAlertService } from '../portal/portal-approval-alert.service';
import { agencyWhatsAppService } from './agency-whatsapp.service';
import { whatsappService } from './whatsapp.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;
const wa = whatsappService as unknown as Record<string, ReturnType<typeof vi.fn>>;

// 14:00 in India, inside the sending hours.
const NOW = new Date('2026-12-28T08:30:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 60 * 60 * 1000);
const TEMPLATE = {
  name: 'approval',
  language: 'en',
  status: 'APPROVED',
  variables: ['1', '2'],
  buttonUrlParamCount: 1,
};

function waitingClient(input: { sentHoursAgo: number; lastHoursAgo?: number; phone?: string }) {
  const client = {
    id: 'client-a',
    name: 'Client A',
    organizationId: 'org-a',
    whatsappPhone: input.phone ?? null,
    whatsappApprovalLastAt: input.lastHoursAgo ? hoursAgo(input.lastHoursAgo) : null,
    whatsappApprovalRemindCount: 0,
    whatsappApprovalRemindKey: null,
  };
  db.socialCustomer.findMany.mockResolvedValueOnce([client]);
  db.socialCustomer.findFirst.mockResolvedValueOnce(client);
  db.socialPost.findMany.mockResolvedValueOnce([
    { id: 'post-1', parentPostId: null, updatedAt: hoursAgo(input.sentHoursAgo) },
  ]);
}

describe('approval reminders', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    db.socialCustomer.findMany.mockReset();
    db.socialCustomer.findFirst.mockReset();
    db.socialPost.findMany.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the approved template from the agency number', async () => {
    waitingClient({ sentHoursAgo: 1, phone: '+91 98888 88888' });
    wa.agencyTemplates.mockResolvedValueOnce([TEMPLATE]);
    await expect(agencyWhatsAppService.runApprovalReminders()).resolves.toEqual({ sent: 1 });
    expect(wa.sendFromAgency).toHaveBeenCalledWith(
      'org-a',
      expect.objectContaining({
        type: 'template',
        to: '919888888888',
        variables: ['Client A', '1'],
        buttonUrlParams: ['portal/content'],
      }),
      { senderName: 'Agency notify', valuesFor: expect.any(Function) }
    );
    // The first email went out an hour ago, when the post was sent to the client.
    expect(portalApprovalAlertService.emailApprovers).not.toHaveBeenCalled();
  });

  it('keeps using the client number when only that one has the template', async () => {
    waitingClient({ sentHoursAgo: 1, phone: '+91 98888 88888' });
    wa.templates.mockResolvedValueOnce([TEMPLATE]);
    await agencyWhatsAppService.runApprovalReminders();
    expect(wa.send).toHaveBeenCalledTimes(1);
    expect(wa.sendFromAgency).not.toHaveBeenCalled();
  });

  it('reminds by email a day later, also without a WhatsApp number, and counts it', async () => {
    waitingClient({ sentHoursAgo: 25 });
    await expect(agencyWhatsAppService.runApprovalReminders()).resolves.toEqual({ sent: 1 });
    expect(portalApprovalAlertService.emailApprovers).toHaveBeenCalledWith('org-a', 'client-a', {
      reminder: true,
    });
    expect(db.socialCustomer.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ whatsappApprovalRemindCount: 1 }),
      })
    );
  });

  it('sends nothing within a day of the last message', async () => {
    waitingClient({ sentHoursAgo: 30, lastHoursAgo: 23, phone: '+91 98888 88888' });
    await expect(agencyWhatsAppService.runApprovalReminders()).resolves.toEqual({ sent: 0 });
    expect(wa.sendFromAgency).not.toHaveBeenCalled();
    expect(portalApprovalAlertService.emailApprovers).not.toHaveBeenCalled();
  });

  it('puts an approver sign-in link only in the button of their own message', async () => {
    waitingClient({ sentHoursAgo: 0, phone: '+91 98888 88888' });
    wa.agencyTemplates.mockResolvedValueOnce([TEMPLATE]);
    await agencyWhatsAppService.sendApprovalAlert('org-a', 'client-a', [
      { to: '917777777777', buttonUrlParam: 'magic?token=x' },
    ]);
    const sent = wa.sendFromAgency.mock.calls.map(
      (call) => call[1] as { to: string; variables: string[]; buttonUrlParams: string[] }
    );
    expect(sent.map((message) => [message.to, message.buttonUrlParams[0]])).toEqual([
      ['919888888888', 'portal/content'],
      ['917777777777', 'magic?token=x'],
    ]);
    expect(sent.every((message) => !message.variables.join().includes('token'))).toBe(true);
  });

  it('says before a send if a WhatsApp message goes too', async () => {
    const plan = (client: object | null) => {
      db.socialCustomer.findFirst.mockResolvedValueOnce(client);
      return agencyWhatsAppService.approvalAlertPlan('org-a', 'client-a');
    };
    const client = {
      whatsappPhone: '+91 98888 88888',
      whatsappApprovalLastAt: null as Date | null,
      approvers: [] as { phone: string }[],
    };
    const byApprover = { ...client, whatsappPhone: null, approvers: [{ phone: '917777777777' }] };
    expect(await plan(client)).toBe('now');
    expect(await plan(byApprover)).toBe('now');
    expect(await plan({ ...client, whatsappApprovalLastAt: hoursAgo(23) })).toBe('later');
    expect(await plan({ ...byApprover, whatsappApprovalLastAt: hoursAgo(23) })).toBeNull();
    // Switched off, or no number at all.
    expect(await plan(null)).toBeNull();
    expect(await plan({ ...client, whatsappPhone: null })).toBeNull();

    vi.setSystemTime(new Date('2026-12-28T16:00:00Z'));
    expect(await plan(client)).toBe('later');
    expect(wa.sendFromAgency).not.toHaveBeenCalled();
  });
});
