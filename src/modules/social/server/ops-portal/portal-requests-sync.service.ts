import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import type { UpdateRequestBody } from './ops-portal.schema';

const include = {
  customer: { select: { opsPortalClientId: true } },
  approver: { select: { name: true, email: true } },
} satisfies Prisma.SocialPortalRequestInclude;

type Row = Prisma.SocialPortalRequestGetPayload<{ include: typeof include }>;

function toRequest(row: Row) {
  return {
    id: row.id,
    customerId: row.customerId,
    opsPortalClientId: row.customer.opsPortalClientId,
    type: row.type,
    title: row.title,
    detail: row.detail,
    status: row.status,
    reply: row.reply,
    requestedBy: row.approver.name || row.approver.email,
    createdAt: row.createdAt.toISOString(),
  };
}

export const portalRequestsSyncService = {
  async list(organizationId: string, status?: string) {
    const rows = await prisma.socialPortalRequest.findMany({
      // Only clients linked in the portal are shared with it.
      where: {
        organizationId,
        customer: { deletedAt: null, opsPortalClientId: { not: null } },
        ...(status ? { status } : {}),
      },
      include,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return rows.map(toRequest);
  },

  async update(organizationId: string, requestId: string, body: UpdateRequestBody) {
    // The agency's "declined" stands: a portal task finishing later does not turn it into "done".
    const updated = await prisma.socialPortalRequest.updateMany({
      where: {
        id: requestId,
        organizationId,
        ...(body.status === 'done' ? { status: { not: 'declined' } } : {}),
      },
      data: {
        status: body.status,
        ...(body.reply !== undefined ? { reply: body.reply } : {}),
      },
    });
    const row = await prisma.socialPortalRequest.findFirst({
      where: { id: requestId, organizationId },
      include,
    });
    if (!row || (updated.count === 0 && row.status !== 'declined')) {
      throw new HttpError(404, 'Request not found');
    }
    return toRequest(row);
  },
};
