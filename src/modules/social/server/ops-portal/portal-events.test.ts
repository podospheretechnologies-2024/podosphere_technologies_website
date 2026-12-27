import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const env = { WHATSAPP_PHONE_NUMBER_ID: 'env-number' };
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => env,
  allowPrivatePortalUrl: () => false,
}));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (value: string) => value }));
const fetchPublicUrl = vi.fn();
vi.mock('@/shared/server/public-fetch', () => ({
  fetchPublicUrl: (...args: unknown[]) => fetchPublicUrl(...args),
}));

const deliver = vi.fn();
vi.mock('./portal-events.queue', () => ({
  opsPortalQueue: { deliver: (...args: unknown[]) => deliver(...args) },
}));

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialOpsPortalLink: { findUnique: vi.fn(), updateMany: vi.fn() },
    socialWhatsAppConnection: { findFirst: vi.fn() },
    socialCustomer: { findMany: vi.fn(), findFirst: vi.fn() },
    user: { findFirst: vi.fn() },
    socialLead: { findFirst: vi.fn() },
    socialIntegration: { findFirst: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { deliverPortalEvent } from './portal-events.delivery';
import type { DeliverPortalEventJobData } from './portal-events.queue';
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

describe('lead.created', () => {
  const lead = {
    id: 'lead-1',
    customerId: 'c1',
    name: 'Asha',
    email: null,
    phone: '+919800000000',
    source: 'facebook',
    payload: { ad_name: 'Diwali ad', campaign_name: 'Diwali', answers: { city: 'Jaipur' } },
    createdAt: new Date('2026-12-26T06:00:00Z'),
  };
  const link = {
    id: 'link-1',
    status: 'active',
    portalBaseUrl: 'https://portal.example.com',
    webhookSecret: 'secret',
  };
  const ON = {
    portalTabs: { shareLeadsWithOpsPortal: true },
    deletedAt: null,
    opsPortalClientId: '123',
  };
  const forClient = (customer: object | null) =>
    db.socialLead.findFirst.mockResolvedValue({ ...lead, customer });

  async function queueLead() {
    forClient(ON);
    await portalEvents.leadCreated('org-a', 'lead-1', 'page-1');
    return deliver.mock.calls[0]![0] as DeliverPortalEventJobData;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    db.socialOpsPortalLink.findUnique.mockResolvedValue(link);
    db.socialIntegration.findFirst.mockResolvedValue({ name: 'My Page' });
    fetchPublicUrl.mockResolvedValue({ response: new Response(null, { status: 200 }) });
  });

  it('queues ids only and reads the details when it is sent', async () => {
    const job = await queueLead();
    expect(JSON.stringify(job)).not.toMatch(/Asha|9800000000|Jaipur/);
    await expect(deliverPortalEvent(job)).resolves.toEqual({ status: 200 });
    const [url, request] = fetchPublicUrl.mock.calls[0]!;
    expect(url).toMatch(/^https:\/\/portal\.example\.com\//);
    expect(JSON.parse(request.body)).toEqual({
      id: job.eventId,
      event: 'lead.created',
      sentAt: expect.any(String),
      organizationId: 'org-a',
      customerId: 'c1',
      opsPortalClientId: '123',
      data: {
        lead: {
          id: 'lead-1',
          name: 'Asha',
          email: null,
          phone: '+919800000000',
          source: 'facebook',
          formName: null,
          adName: 'Diwali ad',
          campaignName: 'Diwali',
          channelName: 'My Page',
          answers: [{ question: 'City', answer: 'Jaipur' }],
          createdAt: '2026-12-26T06:00:00.000Z',
        },
      },
    });
  });

  const notShared: [string, object | null][] = [
    ['the switch is off', { ...ON, portalTabs: null }],
    ['the client is deleted', { ...ON, deletedAt: new Date() }],
    ['the client is not linked', { ...ON, opsPortalClientId: null }],
    ['the lead has no client', null],
  ];

  it.each(notShared)('is not queued when %s', async (_case, customer) => {
    forClient(customer);
    await portalEvents.leadCreated('org-a', 'lead-1');
    expect(deliver).not.toHaveBeenCalled();
  });

  it.each([
    ...notShared,
    ['the client is linked to another portal client', { ...ON, opsPortalClientId: '456' }],
  ] as [string, object | null][])('is dropped if by then %s', async (_case, customer) => {
    const job = await queueLead();
    forClient(customer);
    await expect(deliverPortalEvent(job)).resolves.toBe('skipped');
    expect(fetchPublicUrl).not.toHaveBeenCalled();
  });

  it.each([
    ['another connection', { ...link, id: 'link-2' }],
    ['another portal', { ...link, portalBaseUrl: 'https://other.example.com' }],
    ['no portal', null],
  ])('is dropped if by then there is %s', async (_case, now) => {
    const job = await queueLead();
    db.socialOpsPortalLink.findUnique.mockResolvedValue(now);
    await expect(deliverPortalEvent(job)).resolves.toBe('skipped');
    expect(fetchPublicUrl).not.toHaveBeenCalled();
  });

  it('never throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.socialLead.findFirst.mockRejectedValue(new Error('db down'));
    await expect(portalEvents.leadCreated('org-a', 'lead-1')).resolves.toBeUndefined();
    log.mockRestore();
  });
});
