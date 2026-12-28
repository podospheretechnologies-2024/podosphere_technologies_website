import type { NextRequest } from 'next/server';
import { addTrendSchema, trendService } from '@/modules/social/server/trends/trend.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Trends of `?client=`, else of the selected client. `?older=1` adds those over 30 days old. */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const scope = await getClientScope('view', searchParams.get('client') ?? undefined);
    return Response.json(
      await trendService.list(scope, { older: searchParams.get('older') === '1' })
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Adds a trend by hand, for this client. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    await trendService.add(scope, addTrendSchema.parse(await request.json()), user.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
