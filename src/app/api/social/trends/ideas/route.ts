import type { NextRequest } from 'next/server';
import { trendService } from '@/modules/social/server/trends/trend.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Asks the AI for post ideas. Costs AI credit, so only a press of the button comes here. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    await trendService.suggest(scope);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
