import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.com' }),
}));
vi.mock('../whatsapp/whatsapp.service', () => ({
  whatsappService: { agencyConfigured: vi.fn().mockResolvedValue(true) },
  WhatsAppWindowError: class extends Error {},
}));
vi.mock('../billing/plan.service', () => ({
  planService: { assertClientCapacity: vi.fn() },
}));

vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    count: vi.fn().mockResolvedValue(0),
  });
  return {
    prisma: {
      socialCustomer: model(),
      socialIntegration: model(),
      socialPortalRequest: model(),
      whatsAppConversation: model(),
      socialPost: model(),
      adAccount: model(),
      socialWhatsAppConnection: model(),
      user: model(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { portalChatService } from './portal-chat.service';
import { portalClientsService } from './portal-clients.service';
import { portalMetricsService } from './portal-metrics.service';
import { portalRequestsSyncService } from './portal-requests-sync.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;
const whereOf = (fn: ReturnType<typeof vi.fn>) =>
  (fn.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;

const ORG = 'org-a';
const OTHER = 'client-of-org-b';
const inOrg = { id: OTHER, organizationId: ORG, deletedAt: null };

describe('ops endpoints tenant isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists clients of the key’s organization only', async () => {
    await portalClientsService.list(ORG);
    expect(whereOf(db.socialCustomer.findMany)).toEqual({ organizationId: ORG, deletedAt: null });
  });

  it('404s update and unlink of another organization’s client', async () => {
    await expect(portalClientsService.update(ORG, OTHER, { name: 'x' })).rejects.toMatchObject({
      status: 404,
    });
    expect(whereOf(db.socialCustomer.updateMany)).toEqual(inOrg);
    await expect(portalClientsService.unlink(ORG, OTHER)).rejects.toMatchObject({ status: 404 });
  });

  it('will not link another organization’s client', async () => {
    await expect(
      portalClientsService.linkOrCreate(ORG, {
        opsPortalClientId: '1',
        name: 'x',
        socialCustomerId: OTHER,
      })
    ).rejects.toMatchObject({ status: 404 });
    expect(db.socialCustomer.updateMany).not.toHaveBeenCalled();
  });

  it('404s metrics and WhatsApp threads before reading any data', async () => {
    await expect(
      portalMetricsService.forClient(ORG, OTHER, '2026-11-01', '2026-11-30')
    ).rejects.toMatchObject({ status: 404 });
    expect(whereOf(db.socialCustomer.findFirst)).toEqual(inOrg);
    expect(db.socialIntegration.findMany).not.toHaveBeenCalled();

    await expect(portalChatService.thread(ORG, OTHER, { limit: 50 })).rejects.toMatchObject({
      status: 404,
    });
    expect(db.whatsAppConversation.findFirst).not.toHaveBeenCalled();
  });

  it('scopes a request update to the organization', async () => {
    await expect(
      portalRequestsSyncService.update(ORG, 'req-of-org-b', { status: 'in_progress' })
    ).rejects.toMatchObject({ status: 404 });
    expect(whereOf(db.socialPortalRequest.updateMany)).toEqual({
      id: 'req-of-org-b',
      organizationId: ORG,
      status: { notIn: ['done', 'declined'] },
    });
  });
});

describe('agency thread', () => {
  beforeEach(() => vi.clearAllMocks());

  it('hides a chat filed under another client, and will not message it', async () => {
    db.socialCustomer.findFirst.mockResolvedValue({
      id: 'client-a',
      whatsappPhone: '+919876543210',
    });
    db.whatsAppConversation.findFirst.mockResolvedValue({
      id: 'conv-1',
      customerId: 'client-b',
      lastInboundAt: new Date(),
    });
    await expect(portalChatService.thread(ORG, 'client-a', { limit: 50 })).resolves.toMatchObject({
      messages: [],
      canSendFreeText: false,
      windowExpiresAt: null,
    });
    await expect(
      portalChatService.send({ organizationId: ORG, apiClientId: 'k' }, 'client-a', { text: 'hi' })
    ).rejects.toMatchObject({ status: 422 });
  });
});
