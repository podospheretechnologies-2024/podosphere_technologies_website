import type { NextRequest } from 'next/server';
import {
  googleAdsExcludeBodySchema,
  googleAdsCustomerIdSchema,
} from '@/modules/social/server/google-ads/google-ads.schema';
import { googleAdsWriteService } from '@/modules/social/server/google-ads/google-ads-write.service';
import { canUseAds } from '@/shared/config/organization';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { getCurrentOrganization } from '@/shared/server/current-organization';
import { errorResponse, HttpError } from '@/shared/server/http-error';

/** ADMIN: exclude a search term with a negative keyword. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { user, impersonatedBy } = await requireRole('ADMIN');
    const scope = await getClientScope('ads_view');
    if (!canUseAds(await getCurrentOrganization())) throw new HttpError(404, 'Not found');
    const accountId = googleAdsCustomerIdSchema.parse((await ctx.params).id);
    const body = googleAdsExcludeBodySchema.parse(await request.json());
    return Response.json(
      await googleAdsWriteService.excludeTerm(scope, accountId, impersonatedBy ?? user.id, body)
    );
  } catch (error) {
    return errorResponse(error);
  }
}
