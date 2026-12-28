import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { metaEventService } from '@/modules/social/server/meta-events/meta-event.service';
import { canUseAds } from '@/shared/config/organization';
import { getClientScope } from '@/shared/server/client-scope';
import { getCurrentOrganization } from '@/shared/server/current-organization';
import { errorResponse, HttpError } from '@/shared/server/http-error';

const querySchema = z.object({
  object: z.literal('ad_account', { error: 'Only object=ad_account can be listed' }),
});

/** Notices from Meta about the ad accounts on screen. Same right as the Ads page. */
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope('ads_view');
    if (!canUseAds(await getCurrentOrganization())) throw new HttpError(404, 'Not found');
    querySchema.parse({ object: request.nextUrl.searchParams.get('object') });
    return Response.json(await metaEventService.listAdNotices(scope));
  } catch (error) {
    return errorResponse(error);
  }
}
