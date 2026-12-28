import type { NextRequest } from 'next/server';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { reviewCardService } from '@/modules/social/server/growth/review-card/review-card.service';
import { errorResponse } from '@/shared/server/http-error';

/** Deletes a card with its proof of consent. The posts made from it stay. */
export async function DELETE(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/growth/review-card/[id]'>
) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('draft');
    await reviewCardService.remove(gc, id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
