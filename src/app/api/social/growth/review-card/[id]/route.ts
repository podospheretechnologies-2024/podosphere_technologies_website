import type { NextRequest } from 'next/server';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { reviewCardService } from '@/modules/social/server/growth/review-card/review-card.service';
import { errorResponse } from '@/shared/server/http-error';

/** How many pictures the card has, and how many of them no post uses. */
export async function GET(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/growth/review-card/[id]'>
) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('draft');
    return Response.json(await reviewCardService.pictures(gc, id));
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Deletes a card with its proof of consent. The posts made from it stay. With `?pictures=unused`
 * its pictures go too, except those in a post.
 */
export async function DELETE(
  request: NextRequest,
  ctx: RouteContext<'/api/social/growth/review-card/[id]'>
) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('draft');
    const withPictures = request.nextUrl.searchParams.get('pictures') === 'unused';
    await reviewCardService.remove(gc, id, { withPictures });
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
