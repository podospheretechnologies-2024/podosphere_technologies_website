import type { NextRequest } from 'next/server';
import { withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { portalTasksService } from '@/modules/social/server/ops-portal/portal-tasks.service';

export async function GET(request: NextRequest) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) =>
    Response.json(await portalTasksService.pending(organizationId))
  );
}
