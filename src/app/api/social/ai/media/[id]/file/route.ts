import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { aiMediaService } from '@/modules/social/server/ai-media/ai-media.service';
import { errorResponse } from '@/shared/server/http-error';

export async function GET(
  request: NextRequest,
  ctx: RouteContext<'/api/social/ai/media/[id]/file'>
) {
  try {
    const { client } = await aiMediaRequest(request);
    return await aiMediaService.file(client, (await ctx.params).id, request.headers.get('range'));
  } catch (error) {
    return errorResponse(error);
  }
}
