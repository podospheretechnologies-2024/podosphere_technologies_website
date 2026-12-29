import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { reviewCardService } from '@/modules/social/server/growth/review-card/review-card.service';
import { errorResponse } from '@/shared/server/http-error';

/** Comments and messages of this client that are labelled as praise. */
export async function GET() {
  try {
    const { gc } = await growthRequest('inbox');
    return Response.json({ messages: await reviewCardService.praise(gc) });
  } catch (error) {
    return errorResponse(error);
  }
}
