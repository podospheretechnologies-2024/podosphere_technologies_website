import type { NextRequest } from 'next/server';
import { adAccountIdSchema, adsDuplicateBodySchema } from '@/modules/social/server/ads/ads.schema';
import { adsWriteService } from '@/modules/social/server/ads/ads-write.service';
import { canUseAds } from '@/shared/config/organization';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { getCurrentOrganization } from '@/shared/server/current-organization';
import { errorResponse, HttpError } from '@/shared/server/http-error';

/** ADMIN: a paused copy of one campaign, ad set or ad. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { user, impersonatedBy } = await requireRole('ADMIN');
    const scope = await getClientScope('ads_view');
    if (!canUseAds(await getCurrentOrganization())) throw new HttpError(404, 'Not found');
    const accountId = adAccountIdSchema.parse((await ctx.params).id);
    const body = adsDuplicateBodySchema.parse(await request.json());
    return Response.json(
      await adsWriteService.duplicate(scope, accountId, impersonatedBy ?? user.id, body)
    );
  } catch (error) {
    return errorResponse(error);
  }
}
