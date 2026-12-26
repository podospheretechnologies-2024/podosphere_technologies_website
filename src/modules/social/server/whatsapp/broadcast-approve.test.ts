import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: vi.fn(), encrypt: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({}) }));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));

const send = vi.fn();
const findBroadcast = vi.fn();
const claimBroadcast = vi.fn();
const findOptedOut = vi.fn();
const updateRecipients = vi.fn();

vi.mock('../whatsapp/whatsapp.service', () => ({
  whatsappService: { send: (...args: unknown[]) => send(...args) },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    whatsAppBroadcast: {
      findFirst: (...args: unknown[]) => findBroadcast(...args),
      updateMany: (...args: unknown[]) => claimBroadcast(...args),
      update: async () => ({}),
    },
    whatsAppBroadcastRecipient: {
      update: async () => ({}),
      updateMany: (...args: unknown[]) => updateRecipients(...args),
    },
    whatsAppConversation: { findMany: (...args: unknown[]) => findOptedOut(...args) },
    whatsAppMessage: { count: async () => 0 },
    socialCustomer: { findFirst: async () => ({ portalTabs: null }) },
  },
}));

import { broadcastService } from './whatsapp-growth.service';

const scope = { organizationId: 'org-1', customerIds: 'all' as const };

describe('broadcastService.approve', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findBroadcast.mockResolvedValue({
      id: 'b-1',
      customerId: 'client-1',
      templateName: 'offer',
      language: 'en',
      variables: [],
      estimatedCostPaise: 100,
      consentAt: null,
      recipients: [
        { id: 'r-1', phone: '6591234567', status: 'pending' },
        { id: 'r-2', phone: '919876500000', status: 'pending' },
      ],
    });
    findOptedOut.mockResolvedValue([]);
    claimBroadcast.mockResolvedValue({ count: 1 });
    send.mockResolvedValue({ messageId: 'wamid.1', waId: null });
  });

  it('sends to the stored number and leaves out people who opted out since', async () => {
    findOptedOut.mockResolvedValue([{ waId: '919876500000' }]);

    expect(await broadcastService.approve(scope, 'b-1')).toMatchObject({
      sent: 1,
      total: 1,
      skippedOptedOut: 1,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]).toMatchObject({ to: '6591234567' });
    expect(updateRecipients).toHaveBeenCalledWith({
      where: { broadcastId: 'b-1', id: { in: ['r-2'] } },
      data: { status: 'skipped_opted_out' },
    });
  });

  it('sends nothing when another approval was first', async () => {
    claimBroadcast.mockResolvedValue({ count: 0 });
    await expect(broadcastService.approve(scope, 'b-1')).rejects.toThrow('already approved');
    expect(send).not.toHaveBeenCalled();
  });
});
