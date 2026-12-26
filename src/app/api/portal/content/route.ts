import type { NextRequest } from 'next/server';
import { portalContentService } from '@/modules/social/server/portal/portal-content.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

/** The client's calendar for one month (`?month=YYYY-MM`, this month without it). */
export async function GET(request: NextRequest) {
  try {
    const session = await requirePortalTab('content', 'view');
    const month = request.nextUrl.searchParams.get('month');
    return Response.json(await portalContentService.get(session, month));
  } catch (error) {
    return errorResponse(error);
  }
}
