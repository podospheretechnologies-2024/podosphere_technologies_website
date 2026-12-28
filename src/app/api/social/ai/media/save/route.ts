import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { videoJobIdsSchema } from '@/modules/social/server/ai-media/ai-media.schema';
import { aiMediaService } from '@/modules/social/server/ai-media/ai-media.service';
import { uploadFileNameSchema } from '@/modules/social/server/media/media.schema';
import { errorResponse } from '@/shared/server/http-error';

/** The finished MP4 as the request body, like the media upload. */
export async function POST(request: NextRequest) {
  try {
    const { client } = await aiMediaRequest(request);
    const jobIds = videoJobIdsSchema.parse(request.headers.get('x-ai-jobs') ?? '');
    const media = await aiMediaService.saveVideo(client, jobIds, {
      fileName: uploadFileNameSchema.parse(
        decodeURIComponent(request.headers.get('x-file-name') ?? '')
      ),
      body: request.body,
      declaredSize: Number(request.headers.get('content-length')) || undefined,
    });
    return Response.json(media, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
