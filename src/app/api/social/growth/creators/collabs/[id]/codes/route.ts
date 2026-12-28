import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { createCreatorCodeSchema } from '@/modules/social/server/creators/creators.schema';
import { creatorsService } from '@/modules/social/server/creators/creators.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';

/** Orders with this coupon code count for the creator. */
export async function POST(
  request: NextRequest,
  ctx: RouteContext<'/api/social/growth/creators/collabs/[id]/codes'>
) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('draft');
    const body = createCreatorCodeSchema.parse(await request.json());
    return Response.json(await creatorsService.addCode(gc, id, body), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
