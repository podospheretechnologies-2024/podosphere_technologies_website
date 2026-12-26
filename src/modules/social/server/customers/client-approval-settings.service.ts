import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import type { ClientApprovalSettings } from '../../types/client';

async function countGroups(where: Prisma.SocialPostWhereInput): Promise<number> {
  const groups = await prisma.socialPost.findMany({
    where: { ...where, deletedAt: null, parentPostId: null },
    distinct: ['group'],
    select: { group: true },
  });
  return groups.length;
}

export const clientApprovalSettingsService = {
  async get(organizationId: string, customerId: string): Promise<ClientApprovalSettings> {
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { clientApprovalSince: true },
    });
    if (!customer) throw new HttpError(404, 'Client not found');
    const since = customer.clientApprovalSince;

    const [scheduled, waiting, activeLogins] = await Promise.all([
      countGroups({
        organizationId,
        customerId,
        state: 'QUEUE',
        ...(since ? { OR: [{ createdAt: { lt: since } }, { approvalStep: 'APPROVED' }] } : {}),
      }),
      countGroups({ organizationId, customerId, state: 'DRAFT', approvalStep: 'CLIENT' }),
      prisma.clientApprover.count({ where: { organizationId, customerId, disabledAt: null } }),
    ]);
    return { since: since?.toISOString() ?? null, scheduled, waiting, activeLogins };
  },

  /**
   * Only changes the switch, never a post: scheduled posts keep their plan when it goes on, and
   * posts waiting for the client keep waiting when it goes off.
   */
  async set(
    organizationId: string,
    customerId: string,
    enabled: boolean
  ): Promise<ClientApprovalSettings> {
    const changed = await prisma.socialCustomer.updateMany({
      // Turning it on twice must not move the date: posts made in between would skip the client.
      where: {
        id: customerId,
        organizationId,
        deletedAt: null,
        clientApprovalSince: enabled ? null : { not: null },
      },
      data: { clientApprovalSince: enabled ? new Date() : null },
    });
    if (changed.count > 0) {
      await logAudit({
        action: enabled ? 'client_approval.on' : 'client_approval.off',
        targetType: 'SocialCustomer',
        targetId: customerId,
      });
    }
    return this.get(organizationId, customerId);
  },
};
