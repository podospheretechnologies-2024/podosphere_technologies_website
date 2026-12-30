import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { creatorLinkSchema } from '@/modules/social/server/creators/creators.schema';
import { creatorsService } from '@/modules/social/server/creators/creators.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';

/** Makes the creator's tracked link, or lets the one they have lead to another page. */
export async function PUT(
  request: NextRequest,
  ctx: RouteContext<'/api/social/growth/creators/collabs/[id]/link'>
) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('draft');
    const { targetUrl } = creatorLinkSchema.parse(await request.json());
    return Response.json(await creatorsService.setLink(gc, id, targetUrl));
  } catch (error) {
    return errorResponse(error);
  }
}
