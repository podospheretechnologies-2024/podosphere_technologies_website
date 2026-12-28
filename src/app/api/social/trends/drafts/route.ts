import type { NextRequest } from 'next/server';
import { trendDraftSchema, trendService } from '@/modules/social/server/trends/trend.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Makes a draft post in internal review from a trend or an idea. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const body = trendDraftSchema.parse(await request.json());
    const { user } = await getAccess();
    return Response.json(await trendService.makeDraft(scope, body, user.id), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
