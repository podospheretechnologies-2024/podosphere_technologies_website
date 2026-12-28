import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { mediaLimitSchema } from '@/modules/social/server/ai-media/ai-media.schema';
import { aiMediaService } from '@/modules/social/server/ai-media/ai-media.service';
import { errorResponse } from '@/shared/server/http-error';

/** The client's monthly limit. 0 switches AI voice and video off. */
export async function PUT(request: NextRequest) {
  try {
    const { client } = await aiMediaRequest(request, { adminOnly: true });
    const { limitUsd } = mediaLimitSchema.parse(await request.json());
    await aiMediaService.setLimit(client, limitUsd);
    return Response.json({ limitUsd });
  } catch (error) {
    return errorResponse(error);
  }
}
