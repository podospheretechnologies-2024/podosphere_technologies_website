import type { NextRequest } from 'next/server';
import { postChangesService } from '@/modules/social/server/approvals/post-changes.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** This post now next to the version the client had before. */
export async function GET(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/posts/[group]/changes'>
) {
  try {
    const { group } = await ctx.params;
    const scope = await getClientScope('view');
    return Response.json({ changes: await postChangesService.forTeam(scope, group) });
  } catch (error) {
    return errorResponse(error);
  }
}
