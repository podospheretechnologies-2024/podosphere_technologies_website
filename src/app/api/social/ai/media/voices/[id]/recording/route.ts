import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { aiConsentService } from '@/modules/social/server/ai-media/ai-consent.service';
import { errorResponse } from '@/shared/server/http-error';

/** The recording of the sentence as the request body. */
export async function PUT(
  request: NextRequest,
  ctx: RouteContext<'/api/social/ai/media/voices/[id]/recording'>
) {
  try {
    const { client } = await aiMediaRequest(request);
    await aiConsentService.recordVoice(client, (await ctx.params).id, request.body);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
