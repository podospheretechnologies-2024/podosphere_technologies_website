import type { NextRequest } from 'next/server';
import {
  pinterestAccountAnalytics,
  pinterestAnalyticsQuerySchema,
  pinterestPinAnalytics,
} from '@/modules/social/server/analytics/pinterest-live';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Live numbers of a Pinterest channel (`integrationId`) or of one published post (`postId`). */
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope('view');
    const query = pinterestAnalyticsQuerySchema.parse(
      Object.fromEntries(request.nextUrl.searchParams)
    );
    const result =
      'postId' in query
        ? await pinterestPinAnalytics(scope, query.postId, query.days)
        : await pinterestAccountAnalytics(scope, query.integrationId, query.days);
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}
