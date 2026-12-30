import type { NextRequest } from 'next/server';
import { makeSchema } from '@/modules/social/server/ai-team/team.schema';
import { teamService } from '@/modules/social/server/ai-team/team.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Gives posts to the maker. No post changes. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const body = makeSchema.parse(await request.json());
    return Response.json(await teamService.make(scope, body, user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
