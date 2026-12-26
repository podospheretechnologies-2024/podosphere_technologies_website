import type { NextRequest } from 'next/server';
import { resolveRange } from '@/modules/social/server/growth/growth.service';
import { insightsQuerySchema } from '@/modules/social/server/insights/insights.schema';
import { insightsSummary } from '@/modules/social/server/insights/insights.service';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { getAccess } from '@/shared/server/access';
import { canViewAds, getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Stored numbers of every source for the clients in scope. Ad numbers need the "View ads" right. */
export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    const scope = await getClientScope('view');
    const query = insightsQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    const timeZone = resolveTimeZone(access.organization.timeZone);
    // No client id: it is only used by the "life" preset, which this route does not accept.
    const range = await resolveRange(
      scope.organizationId,
      '',
      query.preset,
      query.from ?? null,
      query.to ?? null,
      timeZone
    );
    return Response.json(
      await insightsSummary(scope, range, { includeAds: canViewAds(access, scope), timeZone })
    );
  } catch (error) {
    return errorResponse(error);
  }
}
