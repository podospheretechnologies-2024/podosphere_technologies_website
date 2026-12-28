import type { NextRequest } from 'next/server';
import {
  addAccountSchema,
  trendReelsService,
} from '@/modules/social/server/trends/trend-reels.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Follows an Instagram business or creator account for this client and reads it right away. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { username } = addAccountSchema.parse(await request.json());
    return Response.json(await trendReelsService.addAccount(scope, username), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
