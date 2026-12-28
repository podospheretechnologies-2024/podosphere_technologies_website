import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { makeClipSchema } from '@/modules/social/server/ai-media/ai-media.schema';
import { aiMediaService } from '@/modules/social/server/ai-media/ai-media.service';
import { errorResponse } from '@/shared/server/http-error';

/** Starts one paid run; the worker does it. */
export async function POST(request: NextRequest) {
  try {
    const { client, access } = await aiMediaRequest(request);
    const body = makeClipSchema.parse(await request.json());
    return Response.json(await aiMediaService.makeClip(client, access.user.id, body), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
