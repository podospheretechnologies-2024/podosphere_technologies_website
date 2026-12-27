import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: { findFirst: vi.fn(), updateMany: vi.fn() },
    socialPost: { findMany: vi.fn(), updateMany: vi.fn() },
    clientApprover: { count: vi.fn().mockResolvedValue(1) },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { clientApprovalSettingsService } from './client-approval-settings.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const since = new Date('2026-12-26T10:00:00Z');

beforeEach(() => {
  vi.clearAllMocks();
  db.socialCustomer!.findFirst!.mockResolvedValue({ clientApprovalSince: since });
  db.socialCustomer!.updateMany!.mockResolvedValue({ count: 1 });
  db.socialPost!.findMany!.mockImplementation(async ({ where }) =>
    where.state === 'QUEUE' ? [{ group: 'a' }, { group: 'b' }] : [{ group: 'c' }]
  );
});

describe('client approval switch', () => {
  it('says how many scheduled posts keep their plan', async () => {
    expect(await clientApprovalSettingsService.get('org-a', 'client-a')).toEqual({
      since: since.toISOString(),
      scheduled: 2,
      waiting: 1,
      activeLogins: 1,
    });
    expect(db.socialPost!.findMany!.mock.calls[0]?.[0].where).toMatchObject({
      organizationId: 'org-a',
      customerId: 'client-a',
      OR: [{ createdAt: { lt: since } }, { approvalStep: 'APPROVED' }],
    });
  });

  it.each([true, false])('set to %s changes the switch once and never a post', async (enabled) => {
    await clientApprovalSettingsService.set('org-a', 'client-a', enabled);
    expect(db.socialCustomer!.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'client-a',
        organizationId: 'org-a',
        deletedAt: null,
        clientApprovalSince: enabled ? null : { not: null },
      },
      data: { clientApprovalSince: enabled ? expect.any(Date) : null },
    });
    expect(db.socialPost!.updateMany).not.toHaveBeenCalled();
    expect(logAudit).toHaveBeenCalledTimes(1);
  });

  it('does not find a client of another organization', async () => {
    db.socialCustomer!.findFirst!.mockResolvedValue(null);
    await expect(clientApprovalSettingsService.get('org-b', 'client-a')).rejects.toMatchObject({
      status: 404,
    });
  });
});
