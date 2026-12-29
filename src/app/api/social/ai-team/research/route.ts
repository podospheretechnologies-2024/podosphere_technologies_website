import type { NextRequest } from 'next/server';
import { keepIdeasSchema, researchSchema } from '@/modules/social/server/ai-team/team.schema';
import { teamService } from '@/modules/social/server/ai-team/team.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Starts the researcher. Costs AI credit, so only a press of the button comes here. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const body = researchSchema.parse(await request.json());
    await teamService.startResearch(scope, body, user.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Which ideas go to the planner and the maker. */
export async function PATCH(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const body = keepIdeasSchema.parse(await request.json());
    await teamService.keepIdeas(scope, body.kept);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
