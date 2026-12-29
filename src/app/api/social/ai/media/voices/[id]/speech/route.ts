import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { aiConsentService } from '@/modules/social/server/ai-media/ai-consent.service';
import { copiedSpeechSchema } from '@/modules/social/server/ai-media/ai-media.schema';
import { AI_SPEECH_MAX_BYTES } from '@/modules/social/config/ai-media';
import { errorResponse, HttpError } from '@/shared/server/http-error';

/** Speech in a copied voice, made in the browser: a form with the WAV and its text. */
export async function POST(
  request: NextRequest,
  ctx: RouteContext<'/api/social/ai/media/voices/[id]/speech'>
) {
  try {
    const { client, access } = await aiMediaRequest(request);
    const size = Number(request.headers.get('content-length'));
    // Read into memory, so an unknown size is refused too.
    if (!(size > 0 && size <= AI_SPEECH_MAX_BYTES)) {
      throw new HttpError(413, 'The voice is too long. Use a shorter text.');
    }
    const { script, speech } = copiedSpeechSchema.parse(
      Object.fromEntries(await request.formData())
    );
    const job = await aiConsentService.saveSpeech(
      client,
      access.user.id,
      (await ctx.params).id,
      script,
      Buffer.from(await speech.arrayBuffer())
    );
    return Response.json(job, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
