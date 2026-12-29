import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { aiConsentService } from '@/modules/social/server/ai-media/ai-consent.service';
import { newVoiceSchema } from '@/modules/social/server/ai-media/ai-media.schema';
import { errorResponse } from '@/shared/server/http-error';

/** Starts the copy of a voice: answers with the sentence its owner has to read out. */
export async function POST(request: NextRequest) {
  try {
    const { client, access } = await aiMediaRequest(request);
    const body = newVoiceSchema.parse(await request.json());
    return Response.json(await aiConsentService.startVoice(client, access.user.id, body), {
      status: 201,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
