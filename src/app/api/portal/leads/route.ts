import type { NextRequest } from 'next/server';
import { portalLeadsQuerySchema } from '@/modules/social/server/portal/portal-leads.schema';
import { portalLeadsService } from '@/modules/social/server/portal/portal-leads.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

/** Client portal Leads — customerId/org only from session. */
export async function GET(request: NextRequest) {
  try {
    const session = await requirePortalTab('leads', 'view');
    const query = portalLeadsQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return Response.json(await portalLeadsService.list(session, query));
  } catch (error) {
    return errorResponse(error);
  }
}
