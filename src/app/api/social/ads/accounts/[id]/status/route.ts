import type { NextRequest } from 'next/server';
import {
  adAccountIdSchema,
  adsEntityStatusBodySchema,
} from '@/modules/social/server/ads/ads.schema';
import { adsWriteService } from '@/modules/social/server/ads/ads-write.service';
import { canUseAds } from '@/shared/config/organization';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { getCurrentOrganization } from '@/shared/server/current-organization';
import { errorResponse, HttpError } from '@/shared/server/http-error';

/** ADMIN: pause or resume selected campaigns / ad sets / ads. Turning on starts spending again. */
export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { user, impersonatedBy } = await requireRole('ADMIN');
    const scope = await getClientScope('ads_view');
    const org = await getCurrentOrganization();
    if (!canUseAds(org)) throw new HttpError(404, 'Not found');
    const accountId = adAccountIdSchema.parse((await ctx.params).id);
    const body = adsEntityStatusBodySchema.parse(await request.json());
    return Response.json(
      await adsWriteService.setEntityStatus(
        scope,
        accountId,
        impersonatedBy ?? user.id,
        body.kind,
        body.ids,
        body.status
      )
    );
  } catch (error) {
    return errorResponse(error);
  }
}
