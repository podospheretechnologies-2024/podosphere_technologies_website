import type { NextRequest } from 'next/server';
import { requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { growthReportsService } from '@/modules/social/server/growth/records.service';

/** ADMIN: show one growth report to its client. Works once per report. */
export async function POST(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/growth/reports/[id]/send'>
) {
  try {
    const { user } = await requireRole('ADMIN');
    const { gc } = await growthRequest('reports');
    const { id } = await ctx.params;
    return Response.json(
      await growthReportsService.send(gc.organizationId, gc.customerId, id, user.id)
    );
  } catch (error) {
    return errorResponse(error);
  }
}
