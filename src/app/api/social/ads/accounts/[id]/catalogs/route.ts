import type { NextRequest } from 'next/server';
import { adAccountIdSchema } from '@/modules/social/server/ads/ads.schema';
import { adsService } from '@/modules/social/server/ads/ads.service';
import { canUseAds } from '@/shared/config/organization';
import { getClientScope } from '@/shared/server/client-scope';
import { getCurrentOrganization } from '@/shared/server/current-organization';
import { errorResponse, HttpError } from '@/shared/server/http-error';

// Catalogs for one ad account's business (requires `ads_view` on its client).
export async function GET(
  request: NextRequest,
  ctx: RouteContext<'/api/social/ads/accounts/[id]/catalogs'>
) {
  try {
    const scope = await getClientScope('ads_view');
    const org = await getCurrentOrganization();
    if (!canUseAds(org)) {
      throw new HttpError(404, 'Not found');
    }
    const accountId = adAccountIdSchema.parse((await ctx.params).id);
    const fresh = request.nextUrl.searchParams.get('fresh') === '1';
    return Response.json(await adsService.catalogs(scope, accountId, { fresh }));
  } catch (error) {
    return errorResponse(error);
  }
}
