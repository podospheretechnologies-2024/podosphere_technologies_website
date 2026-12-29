import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { postSalesService } from '@/modules/social/server/post-sales/post-sales.service';

export async function DELETE(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/growth/post-sales/codes/[id]'>
) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('draft');
    await postSalesService.removeCode(gc, id);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
