import type { NextRequest } from 'next/server';
import { teamService } from '@/modules/social/server/ai-team/team.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ group: string }> };

/** Takes the post out of the work file; the version from before comes back. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    return Response.json(await teamService.stop(scope, (await params).group));
  } catch (error) {
    return errorResponse(error);
  }
}
