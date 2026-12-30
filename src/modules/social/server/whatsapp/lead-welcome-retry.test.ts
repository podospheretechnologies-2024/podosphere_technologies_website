import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('../notifications/notification.service', () => ({ notificationService: {} }));

const findLead = vi.fn();
const findDue = vi.fn();
const updateLead = vi.fn();
const send = vi.fn();
const retryFailedPushes = vi.fn();
const crmAnswersFor = vi.fn(async () => false);

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialLead: {
      findUnique: (...args: unknown[]) => findLead(...args),
      findMany: (...args: unknown[]) => findDue(...args),
      update: (...args: unknown[]) => updateLead(...args),
      updateMany: async () => ({ count: 1 }),
    },
    socialWhatsAppLeadFlow: {
      findFirst: async () => ({
        enabled: true,
        welcomeTemplate: 'welcome',
        welcomeLanguage: 'en',
        followUp1Template: null,
      }),
    },
  },
}));
vi.mock('../podocrm/podocrm-lead-sync.service', () => ({
  podoCrmLeadSyncService: { retryFailedPushes: () => retryFailedPushes() },
}));
vi.mock('./whatsapp-chat.repository', () => ({
  whatsappChatRepository: { findConversation: async () => null, hasOptedOut: async () => false },
}));
vi.mock('./whatsapp.service', () => ({
  whatsappService: {
    templates: async () => [{ name: 'welcome', language: 'en', variables: [] }],
    send: (...args: unknown[]) => send(...args),
    crmAnswersFor: () => crmAnswersFor(),
  },
}));

import { leadWhatsAppService } from './lead-whatsapp.service';

function lead(ageMs: number) {
  return {
    id: 'lead-1',
    organizationId: 'org-1',
    customerId: 'client-1',
    source: 'facebook',
    stage: 'new',
    phone: '9876543210',
    waId: '919876543210',
    waStep: 0,
    waNextAt: null,
    waRepliedAt: null,
    payload: {},
    createdAt: new Date(Date.now() - ageMs),
  };
}
const busy = Object.assign(new Error('busy'), { temporary: true });

describe('the number a lead is messaged from', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateLead.mockResolvedValue({});
  });

  it("is the lead's own client's number", async () => {
    findLead.mockResolvedValue(lead(1000));
    await leadWhatsAppService.onNewLead('lead-1');
    expect(send.mock.calls[0][0]).toEqual({ organizationId: 'org-1', customerIds: ['client-1'] });
  });

  it('gets new values when the template turns out to be another one', async () => {
    findLead.mockResolvedValue({ ...lead(1000), name: 'Asha' });
    await leadWhatsAppService.onNewLead('lead-1');
    const [, input, { valuesFor }] = send.mock.calls[0];
    expect(input.variables).toEqual([]);
    expect(valuesFor({ variables: ['1', 'phone'] })).toEqual({ variables: ['Asha', '9876543210'] });
  });

  it("is never a client's number when the lead has no client", async () => {
    findLead.mockResolvedValue({ ...lead(1000), customerId: null });
    await leadWhatsAppService.onNewLead('lead-1');
    expect(send.mock.calls[0][0]).toEqual({ organizationId: 'org-1', customerIds: 'unassigned' });
  });
});

describe('lead welcome retries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findDue.mockResolvedValue([]);
    updateLead.mockResolvedValue({});
  });

  it('plans another try after a temporary failure', async () => {
    findLead.mockResolvedValue(lead(1000));
    send.mockImplementation(async () => {
      throw busy;
    });
    await leadWhatsAppService.onNewLead('lead-1');
    expect(updateLead.mock.calls[0][0].data.waError).toBe('busy');
    expect(updateLead.mock.calls[0][0].data.waNextAt).toBeInstanceOf(Date);
  });

  it('gives up on a permanent failure and on a lead older than 24 hours', async () => {
    findLead.mockResolvedValue(lead(1000));
    send.mockImplementation(async () => {
      throw new Error('Template not found');
    });
    await leadWhatsAppService.onNewLead('lead-1');
    expect(updateLead.mock.calls[0][0].data.waNextAt).toBe(null);

    findDue.mockResolvedValue([lead(25 * 60 * 60_000)]);
    send.mockImplementation(async () => {
      throw busy;
    });
    await leadWhatsAppService.runFollowUps();
    expect(updateLead.mock.calls[1][0].data.waNextAt).toBe(null);
  });

  it('sends the welcome from the worker when the retry is due', async () => {
    findDue.mockResolvedValue([lead(11 * 60_000)]);
    send.mockResolvedValue({ messageId: 'wamid.1', waId: null });
    expect(await leadWhatsAppService.runFollowUps()).toEqual({ sent: 1, stopped: 0 });
    expect(updateLead.mock.calls[0][0].data).toMatchObject({ waStep: 1, waError: null });
    expect(retryFailedPushes).toHaveBeenCalledTimes(1);
  });
});
