import type { NextRequest } from 'next/server';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { periodReportApproveSchema } from '@/modules/social/server/growth/period-report.schema';
import { periodReportsService } from '@/modules/social/server/growth/period-report.service';
import { errorResponse } from '@/shared/server/http-error';

/** Approves a draft, or opens an approved report again. Nothing goes to the client. */
export async function POST(
  request: NextRequest,
  ctx: RouteContext<'/api/social/growth/period-reports/[id]/approve'>
) {
  try {
    const { gc, userId } = await growthRequest('approve', { ads: true });
    const { id } = await ctx.params;
    const { approved, version } = periodReportApproveSchema.parse(await request.json());
    await periodReportsService.setApproved(gc, id, { approved, version }, userId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
