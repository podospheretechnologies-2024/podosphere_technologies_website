import type { NextRequest } from 'next/server';
import { readInstagramLocation } from '@/modules/social/server/integrations/providers/meta/instagram-location';
import { DRAFT_WORK } from '@/modules/social/server/posts/post-access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** The address a post can have, for people who may write posts of the channel's client. */
export async function GET(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/integrations/[id]/instagram-location'>
) {
  try {
    const { id } = await ctx.params;
    const scope = await getClientScope(DRAFT_WORK);
    return Response.json(await readInstagramLocation(scope, id), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
