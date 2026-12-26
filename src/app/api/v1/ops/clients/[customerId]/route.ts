import type { NextRequest } from 'next/server';
import { readJson, withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { updateClientSchema } from '@/modules/social/server/ops-portal/ops-portal.schema';
import { portalClientsService } from '@/modules/social/server/ops-portal/portal-clients.service';

type Params = { params: Promise<{ customerId: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) => {
    const { customerId } = await params;
    const body = updateClientSchema.parse(await readJson(request));
    return Response.json({
      client: await portalClientsService.update(organizationId, customerId, body),
    });
  });
}
