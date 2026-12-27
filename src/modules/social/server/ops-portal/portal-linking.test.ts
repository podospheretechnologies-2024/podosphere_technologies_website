import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ APP_URL: 'https://social.example.test' }),
  allowPrivatePortalUrl: () => false,
}));
vi.mock('@/shared/lib/crypto', () => ({
  encrypt: (value: string) => value,
  randomToken: () => 'r',
}));
vi.mock('@/shared/server/public-fetch', () => ({ assertPublicUrl: vi.fn() }));
vi.mock('./ops-portal.audit', () => ({ opsAudit: vi.fn() }));
vi.mock('../api-clients/api-client.service', () => ({
  apiClientService: { create: vi.fn().mockResolvedValue({ id: 'key-2', token: 't' }) },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialOpsPortalLink: { findUnique: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
    socialApiClient: { findFirst: vi.fn().mockResolvedValue(null), updateMany: vi.fn() },
    socialCustomer: {
      updateMany: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { portalClientsService } from './portal-clients.service';
import { portalLinkService } from './portal-link.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const PORTAL = 'https://portal.example.test';
const connect = () =>
  portalLinkService.connect({
    organizationId: 'org-a',
    baseUrl: PORTAL,
    actorUserId: 'u1',
    actorRole: 'OWNER',
  });
const unlinksEveryone = {
  where: { organizationId: 'org-a', opsPortalClientId: { not: null } },
  data: { opsPortalClientId: null },
};

describe('which clients are linked', () => {
  beforeEach(() => vi.clearAllMocks());

  it('starts a new connection, and one to another portal, with no linked client', async () => {
    db.socialOpsPortalLink.findUnique.mockResolvedValue(null);
    await connect();
    expect(db.socialCustomer.updateMany).toHaveBeenCalledWith(unlinksEveryone);

    db.socialCustomer.updateMany.mockClear();
    db.socialOpsPortalLink.findUnique.mockResolvedValue({
      apiClientId: 'key-1',
      portalBaseUrl: 'https://old.example.test',
      updatedAt: new Date(0),
    });
    await connect();
    expect(db.socialCustomer.updateMany).toHaveBeenCalledWith(unlinksEveryone);
  });

  it('keeps the linked clients when only the keys change', async () => {
    db.socialOpsPortalLink.findUnique.mockResolvedValue({
      apiClientId: 'key-1',
      portalBaseUrl: PORTAL,
      updatedAt: new Date(0),
    });
    await connect();
    expect(db.socialCustomer.updateMany).not.toHaveBeenCalled();
  });

  it('unlinks every client on disconnect', async () => {
    db.socialOpsPortalLink.findUnique.mockResolvedValue({
      apiClientId: 'key-1',
      portalBaseUrl: PORTAL,
      updatedAt: new Date(0),
    });
    await portalLinkService.disconnect('org-a', 'u1');
    expect(db.socialCustomer.updateMany).toHaveBeenCalledWith(unlinksEveryone);
  });

  it('tells the portal no more than the name of a client that is not linked', async () => {
    const row = {
      clientType: 'agency',
      whatsappPhone: '+15550100',
      createdAt: new Date(0),
      integrations: [{ providerIdentifier: 'instagram', name: 'Page' }],
    };
    db.socialCustomer.findMany.mockResolvedValue([
      { ...row, id: 'c1', name: 'Linked', opsPortalClientId: '7' },
      { ...row, id: 'c2', name: 'Other', opsPortalClientId: null },
    ]);
    const [linked, other] = await portalClientsService.list('org-a');
    expect(linked).toMatchObject({ whatsappPhone: '+15550100', channels: [{ name: 'Page' }] });
    expect(other).toMatchObject({
      name: 'Other',
      clientType: null,
      whatsappPhone: null,
      channels: [],
    });
  });
});
