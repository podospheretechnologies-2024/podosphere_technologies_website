import type { NextRequest } from 'next/server';
import { adsOverviewQuerySchema } from '@/modules/social/server/ads/ads.schema';
import {
  googleAdsCustomerIdSchema,
  googleAdsReportViewSchema,
} from '@/modules/social/server/google-ads/google-ads.schema';
import { googleAdsReport } from '@/modules/social/server/google-ads/google-ads-report.service';
import { canUseAds } from '@/shared/config/organization';
import { getAccess } from '@/shared/server/access';
import { getClientScope, singleAssignedCustomerId } from '@/shared/server/client-scope';
import { getCurrentOrganization } from '@/shared/server/current-organization';
import { errorResponse, HttpError } from '@/shared/server/http-error';
import { assertSeesAll } from '@/shared/server/own-scope';

// One extra table of a Google Ads account (?view=search_terms, keywords, …). Saved for a day;
// ?fresh=1 is the Refresh button.
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const scope = await getClientScope('ads_view');
    if (!canUseAds(await getCurrentOrganization())) throw new HttpError(404, 'Not found');
    const accountId = googleAdsCustomerIdSchema.parse((await ctx.params).id);
    const params = Object.fromEntries(request.nextUrl.searchParams);
    const view = googleAdsReportViewSchema.parse(params.view);
    const date = adsOverviewQuerySchema.parse(params);
    // The people behind the leads need the `leads` right as well, like on the Meta side.
    if (view === 'leads' && !(await getAccess()).can('leads', singleAssignedCustomerId(scope))) {
      throw new HttpError(403, 'You need the leads right on this client to see form answers.');
    }
    if (view === 'leads') assertSeesAll(scope, 'the list of form answers');
    return Response.json(
      await googleAdsReport(scope, accountId, date, view, { fresh: params.fresh === '1' })
    );
  } catch (error) {
    return errorResponse(error);
  }
}
