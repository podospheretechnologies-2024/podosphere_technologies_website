import type { NextRequest } from 'next/server';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { reviewLinkSchema } from '@/modules/social/server/growth/review-card/review-card.schema';
import { reviewCardService } from '@/modules/social/server/growth/review-card/review-card.service';
import { errorResponse } from '@/shared/server/http-error';

/** Saves the client's Google review link. Printed codes point to it, so it needs the approve right. */
export async function PUT(request: NextRequest) {
  try {
    const { gc } = await growthRequest('approve');
    const { link } = reviewLinkSchema.parse(await request.json());
    return Response.json(await reviewCardService.setLink(gc, link));
  } catch (error) {
    return errorResponse(error);
  }
}
