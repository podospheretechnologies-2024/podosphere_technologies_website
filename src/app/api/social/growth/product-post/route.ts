import type { NextRequest } from 'next/server';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { saveProductPostSchema } from '@/modules/social/server/growth/product-post/product-post.schema';
import { productPostService } from '@/modules/social/server/growth/product-post/product-post.service';
import { errorResponse } from '@/shared/server/http-error';
import { assertRateLimit } from '@/shared/server/rate-limit';

/** Saves per 15 minutes; one can hold up to 18 pictures. */
const SAVES = 20;

/** Makes the pictures and saves them as draft posts. Nothing is scheduled, published or sent. */
export async function POST(request: NextRequest) {
  try {
    const { gc, userId } = await growthRequest('draft');
    const body = saveProductPostSchema.parse(await request.json());
    await assertRateLimit(
      `product-post:${userId}`,
      'Too many saves in a short time. Try again in a few minutes.',
      SAVES
    );
    return Response.json(await productPostService.saveDrafts(gc.scope, body));
  } catch (error) {
    return errorResponse(error);
  }
}
