import type { NextRequest } from 'next/server';
import { listPinterestBoards } from '@/modules/social/server/integrations/providers/pinterest/pinterest-boards';
import { DRAFT_WORK } from '@/modules/social/server/posts/post-access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** The boards a pin can go to, for people who may write posts of the channel's client. */
export async function GET(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/integrations/[id]/boards'>
) {
  try {
    const { id } = await ctx.params;
    const scope = await getClientScope(DRAFT_WORK);
    return Response.json(await listPinterestBoards(scope, id), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
