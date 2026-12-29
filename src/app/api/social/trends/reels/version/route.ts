import type { NextRequest } from 'next/server';
import {
  ownVersionSchema,
  trendReelsService,
} from '@/modules/social/server/trends/trend-reels.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** "Make our own version". May cost AI credit, so only a press of the button comes here. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const body = ownVersionSchema.parse(await request.json());
    return Response.json(await trendReelsService.ownVersion(scope, body));
  } catch (error) {
    return errorResponse(error);
  }
}
