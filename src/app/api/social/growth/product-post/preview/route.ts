import type { NextRequest } from 'next/server';
import { PICTURE_WARNINGS_HEADER } from '@/modules/social/config/product-post';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { productPreviewSchema } from '@/modules/social/server/growth/product-post/product-post.schema';
import { productPostService } from '@/modules/social/server/growth/product-post/product-post.service';
import { errorResponse } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';

/** Three pictures per change of the design, for somebody who tries everything. */
const PREVIEWS = 240;
const WINDOW_SECONDS = 5 * 60;

/** One picture as it would be saved. Nothing is stored. */
export async function POST(request: NextRequest) {
  try {
    const { gc, userId } = await growthRequest('draft');
    const body = productPreviewSchema.parse(await request.json());
    await assertRateLimitOf(
      `product-preview:${userId}`,
      PREVIEWS,
      WINDOW_SECONDS,
      'Too many previews. Wait a few minutes.'
    );
    const { data, warnings } = await productPostService.preview(gc.scope, body, request.signal);
    return new Response(new Uint8Array(data), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'no-store',
        [PICTURE_WARNINGS_HEADER]: encodeURIComponent(JSON.stringify(warnings)),
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
