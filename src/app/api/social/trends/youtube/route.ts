import type { NextRequest } from 'next/server';
import {
  youtubeTopicSchema,
  youtubeTrendsService,
} from '@/modules/social/server/trends/youtube-trends.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Popular and short videos on YouTube in India, from the last daily read. */
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'view',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    return Response.json(await youtubeTrendsService.list(scope));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Sets the topic of this client; an empty one stops it. */
export async function PUT(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { topic } = youtubeTopicSchema.parse(await request.json());
    return Response.json(await youtubeTrendsService.setTopic(scope, topic));
  } catch (error) {
    return errorResponse(error);
  }
}
