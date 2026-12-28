import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { aiMediaService } from '@/modules/social/server/ai-media/ai-media.service';
import { errorResponse } from '@/shared/server/http-error';

export async function DELETE(
  request: NextRequest,
  ctx: RouteContext<'/api/social/ai/media/[id]'>
) {
  try {
    const { client } = await aiMediaRequest(request);
    await aiMediaService.remove(client, (await ctx.params).id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
