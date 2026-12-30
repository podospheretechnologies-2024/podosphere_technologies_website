import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { creatorsService } from '@/modules/social/server/creators/creators.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';

/** Like the codes of posts: whoever may add one may take it off again. */
export async function DELETE(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/growth/creators/codes/[id]'>
) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('draft');
    await creatorsService.removeCode(gc, id);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
