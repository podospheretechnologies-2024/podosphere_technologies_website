import type { NextRequest } from 'next/server';
import { withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { requestsQuerySchema } from '@/modules/social/server/ops-portal/ops-portal.schema';
import { portalRequestsSyncService } from '@/modules/social/server/ops-portal/portal-requests-sync.service';

export async function GET(request: NextRequest) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) => {
    const { status } = requestsQuerySchema.parse(
      Object.fromEntries(request.nextUrl.searchParams)
    );
    return Response.json({
      requests: await portalRequestsSyncService.list(organizationId, status),
    });
  });
}
