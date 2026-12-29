import type { NextRequest } from 'next/server';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { periodReportEditSchema } from '@/modules/social/server/growth/period-report.schema';
import { periodReportsService } from '@/modules/social/server/growth/period-report.service';
import { errorResponse } from '@/shared/server/http-error';

/** Changes the wording of a draft; the numbers cannot be edited. */
export async function PATCH(
  request: NextRequest,
  ctx: RouteContext<'/api/social/growth/period-reports/[id]'>
) {
  try {
    const { gc } = await growthRequest('reports', { ads: true });
    const { id } = await ctx.params;
    const input = periodReportEditSchema.parse(await request.json());
    await periodReportsService.update(gc, id, input);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
