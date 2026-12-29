import type { NextRequest } from 'next/server';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { qrQuerySchema } from '@/modules/social/server/growth/review-card/review-card.schema';
import { reviewCardService } from '@/modules/social/server/growth/review-card/review-card.service';
import { errorResponse } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';

const FILES = 60;
const WINDOW_SECONDS = 5 * 60;

/** The QR code of the client's review link as SVG or PNG, or the A6 card to print. */
export async function GET(request: NextRequest) {
  try {
    const { gc, userId } = await growthRequest('view');
    const query = qrQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    await assertRateLimitOf(
      `review-qr:${userId}`,
      FILES,
      WINDOW_SECONDS,
      'Too many files. Wait a few minutes.'
    );
    const { body, type, fileName } = await reviewCardService.qr(gc, query);
    return new Response(typeof body === 'string' ? body : new Uint8Array(body), {
      headers: {
        'Content-Type': type,
        'Content-Disposition': `inline; filename="${fileName}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
