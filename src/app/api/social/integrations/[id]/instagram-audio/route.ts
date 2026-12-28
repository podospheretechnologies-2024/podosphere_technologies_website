import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { listInstagramAudio } from '@/modules/social/server/integrations/providers/meta/instagram-audio';
import { DRAFT_WORK } from '@/modules/social/server/posts/post-access';
import {
  INSTAGRAM_AUDIO_KINDS,
  INSTAGRAM_AUDIO_QUERY_MAX_LENGTH,
} from '@/modules/social/types/instagram-audio';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const querySchema = z.object({
  type: z.enum(INSTAGRAM_AUDIO_KINDS, 'Pick music or original sounds').default('music'),
  q: z
    .string()
    .trim()
    .max(INSTAGRAM_AUDIO_QUERY_MAX_LENGTH, 'The search text is too long')
    .default(''),
});

/** Sounds for a reel, for people who may write posts of the channel's client. */
export async function GET(
  request: NextRequest,
  ctx: RouteContext<'/api/social/integrations/[id]/instagram-audio'>
) {
  try {
    const { id } = await ctx.params;
    const scope = await getClientScope(DRAFT_WORK);
    const { type, q } = querySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return Response.json(await listInstagramAudio(scope, id, { kind: type, query: q }), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
