import type { NextRequest } from 'next/server';
import { readJson, withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { deskSyncSchema, syncIdSchema } from '@/modules/social/server/ops-portal/ops-portal.schema';
import { portalDeskService } from '@/modules/social/server/ops-portal/portal-desk.service';

export async function PUT(request: NextRequest) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) => {
    const syncId = syncIdSchema.parse(request.headers.get('x-podo-sync-id'));
    const body = deskSyncSchema.parse(await readJson(request));
    return Response.json(await portalDeskService.sync(organizationId, body, syncId));
  });
}
