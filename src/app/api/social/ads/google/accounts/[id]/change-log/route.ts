import type { NextRequest } from 'next/server';
import { googleAdsCustomerIdSchema } from '@/modules/social/server/google-ads/google-ads.schema';
import { googleAdsWriteService } from '@/modules/social/server/google-ads/google-ads-write.service';
import { canUseAds } from '@/shared/config/organization';
import { getClientScope } from '@/shared/server/client-scope';
import { getCurrentOrganization } from '@/shared/server/current-organization';
import { errorResponse, HttpError } from '@/shared/server/http-error';

// Changes made to this Google Ads account from Podo Social.
export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const scope = await getClientScope('ads_view');
    if (!canUseAds(await getCurrentOrganization())) throw new HttpError(404, 'Not found');
    const accountId = googleAdsCustomerIdSchema.parse((await ctx.params).id);
    return Response.json({ changes: await googleAdsWriteService.changeLog(scope, accountId) });
  } catch (error) {
    return errorResponse(error);
  }
}
