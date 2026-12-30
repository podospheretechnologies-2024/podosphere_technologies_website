import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { updateDeliverableSchema } from '@/modules/social/server/creators/creators.schema';
import { creatorsService } from '@/modules/social/server/creators/creators.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';

type Context = RouteContext<'/api/social/growth/creators/deliverables/[id]'>;

/** Dates, status, link to the post, ad label, file and the permission to use it. */
export async function PATCH(request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { gc, userId } = await growthRequest('draft');
    const body = updateDeliverableSchema.parse(await request.json());
    await creatorsService.updateDeliverable(gc, id, body, userId);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('approve');
    await creatorsService.removeDeliverable(gc, id);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
