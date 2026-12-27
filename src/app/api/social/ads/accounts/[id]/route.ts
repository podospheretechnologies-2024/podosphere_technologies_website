import type { NextRequest } from 'next/server';
import { adAccountIdSchema, adsOverviewQuerySchema } from '@/modules/social/server/ads/ads.schema';
import { adsService } from '@/modules/social/server/ads/ads.service';
import { canUseAds } from '@/shared/config/organization';
import { getAccess } from '@/shared/server/access';
import { getClientScope, singleAssignedCustomerId } from '@/shared/server/client-scope';
import { getCurrentOrganization } from '@/shared/server/current-organization';
import { errorResponse, HttpError } from '@/shared/server/http-error';

// Totals, daily spend and campaigns for one ad account (requires `ads_view` on its client).
export async function GET(
  request: NextRequest,
  ctx: RouteContext<'/api/social/ads/accounts/[id]'>
) {
  try {
    const scope = await getClientScope('ads_view');
    const org = await getCurrentOrganization();
    if (!canUseAds(org)) {
      throw new HttpError(404, 'Not found');
    }
    const accountId = adAccountIdSchema.parse((await ctx.params).id);
    const date = adsOverviewQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    const overview = await adsService.overview(scope, accountId, date, {
      fresh: request.nextUrl.searchParams.get('fresh') === '1',
    });
    // The people behind the leads need the `leads` permission; the counts are part of the ad numbers.
    const access = await getAccess();
    const maySeeLeads = access.can('leads', singleAssignedCustomerId(scope));
    return Response.json(maySeeLeads ? overview : { ...overview, leads: [] });
  } catch (error) {
    return errorResponse(error);
  }
}
