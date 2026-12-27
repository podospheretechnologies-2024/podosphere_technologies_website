import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { aiMediaService } from '@/modules/social/server/ai-media/ai-media.service';
import { errorResponse } from '@/shared/server/http-error';

export async function GET(request: NextRequest) {
  try {
    const { client, isAdmin } = await aiMediaRequest(request);
    return Response.json(await aiMediaService.overview(client, isAdmin));
  } catch (error) {
    return errorResponse(error);
  }
}
