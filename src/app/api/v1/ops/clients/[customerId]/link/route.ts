import type { NextRequest } from 'next/server';
import { withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { portalClientsService } from '@/modules/social/server/ops-portal/portal-clients.service';

type Params = { params: Promise<{ customerId: string }> };

export async function DELETE(request: NextRequest, { params }: Params) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) => {
    const { customerId } = await params;
    await portalClientsService.unlink(organizationId, customerId);
    return Response.json({ ok: true });
  });
}
