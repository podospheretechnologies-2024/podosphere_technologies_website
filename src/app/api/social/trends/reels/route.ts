import type { NextRequest } from 'next/server';
import { trendReelsService } from '@/modules/social/server/trends/trend-reels.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Reels of the accounts this client follows, from the last nightly read. */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const scope = await getClientScope('view', searchParams.get('client') ?? undefined);
    return Response.json(
      await trendReelsService.list(scope, { older: searchParams.get('older') === '1' })
    );
  } catch (error) {
    return errorResponse(error);
  }
}
