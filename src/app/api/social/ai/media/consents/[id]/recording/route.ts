import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { aiConsentService } from '@/modules/social/server/ai-media/ai-consent.service';
import { errorResponse } from '@/shared/server/http-error';

export async function GET(
  request: NextRequest,
  ctx: RouteContext<'/api/social/ai/media/consents/[id]/recording'>
) {
  try {
    const { client } = await aiMediaRequest(request);
    return await aiConsentService.recording(
      client,
      (await ctx.params).id,
      request.headers.get('range')
    );
  } catch (error) {
    return errorResponse(error);
  }
}
