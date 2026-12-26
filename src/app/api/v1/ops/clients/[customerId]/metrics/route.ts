import type { NextRequest } from 'next/server';
import { withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { metricsQuerySchema } from '@/modules/social/server/ops-portal/ops-portal.schema';
import { portalMetricsService } from '@/modules/social/server/ops-portal/portal-metrics.service';

type Params = { params: Promise<{ customerId: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) => {
    const { customerId } = await params;
    const { from, to } = metricsQuerySchema.parse(
      Object.fromEntries(request.nextUrl.searchParams)
    );
    return Response.json(
      await portalMetricsService.forClient(organizationId, customerId, from, to)
    );
  });
}
