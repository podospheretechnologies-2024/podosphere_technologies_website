import type { NextRequest } from 'next/server';
import { scopeForPostChange } from '@/modules/social/server/posts/post-access';
import { postService } from '@/modules/social/server/posts/post.service';
import { errorResponse } from '@/shared/server/http-error';

// Publishes the failed channels of a post again; channels that are live stay as they are.
export async function POST(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/posts/[group]/retry'>
) {
  try {
    const { group } = await ctx.params;
    const scope = await scopeForPostChange(group, 'publish');
    await postService.retryFailed(scope, group);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
