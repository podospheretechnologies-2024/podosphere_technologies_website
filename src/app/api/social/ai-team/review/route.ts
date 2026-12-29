import type { NextRequest } from 'next/server';
import { reviewSchema } from '@/modules/social/server/ai-team/team.schema';
import { teamService } from '@/modules/social/server/ai-team/team.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Gives posts to the reviewer. No post changes. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const body = reviewSchema.parse(await request.json());
    return Response.json(await teamService.review(scope, body.groups, user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
