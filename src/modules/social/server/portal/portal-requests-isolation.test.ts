import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { clientRequested: vi.fn() },
}));
vi.mock('../ops-portal/portal-events.service', () => ({
  portalEvents: { portalRequestCreated: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({
      id: 'req-1',
      type: 'post',
      title: 'Need a reel',
      detail: null,
      status: 'open',
      reply: null,
      createdAt: new Date('2026-11-10T00:00:00Z'),
      updatedAt: new Date('2026-11-10T00:00:00Z'),
    }),
    update: vi.fn().mockResolvedValue({
      id: 'req-1',
      type: 'post',
      title: 'Need a reel',
      detail: null,
      status: 'done',
      reply: 'Shipped',
      createdAt: new Date('2026-11-10T00:00:00Z'),
      updatedAt: new Date('2026-11-10T00:00:00Z'),
    }),
  });
  return {
    prisma: {
      socialPortalRequest: model(),
      socialCustomer: model(),
      organization: { findUnique: vi.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { portalRequestsService } from './portal-requests.service';

const ORG = 'org-a';
const CLIENT_A = 'client-a';
const CLIENT_B = 'client-b';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

function whereOf(fn: ReturnType<typeof vi.fn>) {
  return (fn.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
}

const session = {
  approverId: 'apr-a',
  organizationId: ORG,
  customerId: CLIENT_A,
  mustChangePassword: false,
};

describe('portal requests tenant isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists requests only for session org + client', async () => {
    await portalRequestsService.listForPortal(session);
    expect(whereOf(db.socialPortalRequest.findMany)).toEqual({
      organizationId: ORG,
      customerId: CLIENT_A,
    });
  });

  it('creates with session org, client, and approver — never from body', async () => {
    await portalRequestsService.createForPortal(session, {
      type: 'post',
      title: 'Need a reel',
    });
    expect(db.socialPortalRequest.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        organizationId: ORG,
        customerId: CLIENT_A,
        approverId: 'apr-a',
      },
    });
  });

  it('takes no request from the agency in "login as client"', async () => {
    const preview = { ...session, agencyPreview: true };
    await expect(
      portalRequestsService.createForPortal(preview, { type: 'post', title: 'Need a reel' })
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      portalRequestsService.createPostRequestForPortal(preview, { title: 'Need a reel' })
    ).rejects.toMatchObject({ status: 403 });
    expect(db.socialPortalRequest.create).not.toHaveBeenCalled();
  });

  it('createPostRequestForPortal always uses session org/client and type post', async () => {
    const sessionB = {
      ...session,
      customerId: CLIENT_B,
      approverId: 'apr-b',
    };
    await portalRequestsService.createPostRequestForPortal(sessionB, {
      title: 'Festival carousel',
      brief: 'Show new SKUs',
      dueDate: '2099-12-01',
    });
    expect(db.socialPortalRequest.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        organizationId: ORG,
        customerId: CLIENT_B,
        approverId: 'apr-b',
        type: 'post',
        title: 'Festival carousel',
        detail: 'Needed by: 1 Dec 2099\n\nShow new SKUs',
      },
    });
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'portal.request_post',
        metadata: expect.objectContaining({
          customerId: CLIENT_B,
          approverId: 'apr-b',
          dueDate: '2099-12-01',
        }),
      })
    );
  });

  it('refuses a day that has passed in the time zone of the workspace, and takes today', async () => {
    // Still 27 December in London, already the 28th in India.
    vi.useFakeTimers({ now: new Date('2026-12-27T20:00:00Z') });
    const ask = (dueDate: string) =>
      portalRequestsService.createPostRequestForPortal(session, { title: 'Reel', dueDate });
    try {
      await expect(ask('2026-12-27')).rejects.toMatchObject({ status: 400 });
      expect(db.socialPortalRequest.create).not.toHaveBeenCalled();
      await expect(ask('2026-12-28')).resolves.toMatchObject({ id: 'req-1' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('createPostRequestForPortal never accepts another client id from the caller', async () => {
    await portalRequestsService.createPostRequestForPortal(session, {
      title: 'Only for A',
    });
    const data = (
      db.socialPortalRequest.create.mock.calls[0]?.[0] as { data: Record<string, unknown> }
    ).data;
    expect(data.customerId).toBe(CLIENT_A);
    expect(data.customerId).not.toBe(CLIENT_B);
  });

  it('agency update looks up request inside org + client', async () => {
    db.socialPortalRequest.findFirst.mockResolvedValueOnce(null);
    await expect(
      portalRequestsService.updateForAgency(ORG, CLIENT_A, 'req-of-b', { status: 'done' })
    ).rejects.toThrow(/Request not found/);
    expect(whereOf(db.socialPortalRequest.findFirst)).toEqual({
      id: 'req-of-b',
      organizationId: ORG,
      customerId: CLIENT_A,
    });
  });

  it('agency list refuses unknown client in this org', async () => {
    db.socialCustomer.findFirst.mockResolvedValueOnce(null);
    await expect(portalRequestsService.listForAgency(ORG, CLIENT_B)).rejects.toThrow(
      /Client not found/
    );
    expect(whereOf(db.socialCustomer.findFirst)).toEqual({
      id: CLIENT_B,
      organizationId: ORG,
      deletedAt: null,
    });
  });
});
