import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const env = { WHATSAPP_PHONE_NUMBER_ID: 'env-number' };
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => env }));

const deliver = vi.fn();
vi.mock('./portal-events.queue', () => ({
  opsPortalQueue: { deliver: (...args: unknown[]) => deliver(...args) },
}));

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialOpsPortalLink: { findUnique: vi.fn() },
    socialWhatsAppConnection: { findFirst: vi.fn() },
    socialCustomer: { findMany: vi.fn(), findFirst: vi.fn() },
    user: { findFirst: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { portalEvents } from './portal-events.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

const inbound = (waId: string) =>
  portalEvents.whatsappReceived({
    organizationId: 'org-a',
    phoneNumberId: 'agency-number',
    waId,
    message: { id: 'm1', text: 'hi', type: 'text', createdAt: new Date('2026-12-23T10:00:00Z') },
  });

describe('portal events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.socialOpsPortalLink.findUnique.mockResolvedValue({ status: 'active' });
    db.socialWhatsAppConnection.findFirst.mockResolvedValue({ phoneNumberId: 'agency-number' });
    db.socialCustomer.findMany.mockResolvedValue([{ id: 'c1', whatsappPhone: '+91 98765 43210' }]);
    db.socialCustomer.findFirst.mockResolvedValue({ opsPortalClientId: '123' });
  });

  it('queues the envelope for a client’s own number', async () => {
    await inbound('919876543210');
    const job = deliver.mock.calls[0]![0] as { eventId: string; body: string };
    expect(JSON.parse(job.body)).toMatchObject({
      id: job.eventId,
      event: 'whatsapp.message.received',
      organizationId: 'org-a',
      customerId: 'c1',
      opsPortalClientId: '123',
      data: { phone: '+91 98765 43210', message: { id: 'm1', text: 'hi' } },
    });
  });

  it('sends nothing about a client that is not linked in the portal', async () => {
    db.socialCustomer.findFirst.mockResolvedValue({ opsPortalClientId: null });
    await inbound('919876543210');
    expect(deliver).not.toHaveBeenCalled();
  });

  it('ignores other senders and messages received on any other number', async () => {
    await inbound('911111111111');
    db.socialWhatsAppConnection.findFirst.mockResolvedValue({ phoneNumberId: 'another-number' });
    await inbound('919876543210');
    expect(deliver).not.toHaveBeenCalled();
    expect(db.socialWhatsAppConnection.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: 'org-a', customerId: null } })
    );
  });

  it('does nothing without a link and never throws when queueing fails', async () => {
    db.socialOpsPortalLink.findUnique.mockResolvedValue(null);
    await inbound('919876543210');
    expect(deliver).not.toHaveBeenCalled();

    db.socialOpsPortalLink.findUnique.mockResolvedValue({ status: 'active' });
    deliver.mockRejectedValueOnce(new Error('redis down'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(inbound('919876543210')).resolves.toBeUndefined();
    log.mockRestore();
  });
});
