import type { NextRequest } from 'next/server';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { saveReviewCardSchema } from '@/modules/social/server/growth/review-card/review-card.schema';
import { reviewCardService } from '@/modules/social/server/growth/review-card/review-card.service';
import { errorResponse } from '@/shared/server/http-error';
import { assertRateLimit } from '@/shared/server/rate-limit';

/** Saves per 15 minutes. */
const SAVES = 30;

/** Earlier cards with their consent, and the client's review link. */
export async function GET() {
  try {
    const { gc, canDraft } = await growthRequest('view');
    return Response.json(await reviewCardService.overview(gc, { canDraft }));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Makes the pictures and saves them as draft posts. Nothing is scheduled, published or sent. */
export async function POST(request: NextRequest) {
  try {
    const { gc, userId, canReadInbox } = await growthRequest('draft');
    const body = saveReviewCardSchema.parse(await request.json());
    await assertRateLimit(
      `review-card:${userId}`,
      'Too many saves in a short time. Try again in a few minutes.',
      SAVES
    );
    return Response.json(await reviewCardService.saveDrafts(gc, body, { userId, canReadInbox }));
  } catch (error) {
    return errorResponse(error);
  }
}
