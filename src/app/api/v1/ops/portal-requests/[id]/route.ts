import type { NextRequest } from 'next/server';
import { readJson, withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { updateRequestSchema } from '@/modules/social/server/ops-portal/ops-portal.schema';
import { portalRequestsSyncService } from '@/modules/social/server/ops-portal/portal-requests-sync.service';

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) => {
    const { id } = await params;
    const body = updateRequestSchema.parse(await readJson(request));
    return Response.json({
      request: await portalRequestsSyncService.update(organizationId, id, body),
    });
  });
}
