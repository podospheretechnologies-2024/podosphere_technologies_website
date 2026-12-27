import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { getAdAdvice } from '@/modules/social/server/ads/ad-advice.service';

/** Ad suggestions for the selected client. Read-only: nothing here changes an ad. */
export async function GET() {
  try {
    const { gc } = await growthRequest('view', { ads: true });
    return Response.json(await getAdAdvice(gc));
  } catch (error) {
    return errorResponse(error);
  }
}
