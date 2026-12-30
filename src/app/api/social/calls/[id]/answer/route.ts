import type { NextRequest } from 'next/server';
import { answerCallSchema } from '@/modules/social/server/whatsapp/whatsapp-call.schema';
import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { errorResponse } from '@/shared/server/http-error';

/** The browser is ready for the audio, so Meta connects the caller. */
export async function POST(
  request: NextRequest,
  ctx: RouteContext<'/api/social/calls/[id]/answer'>
) {
  try {
    const { id } = await ctx.params;
    const { sdp } = answerCallSchema.parse(await request.json());
    return Response.json(await whatsappCallService.answer(id, sdp));
  } catch (error) {
    return errorResponse(error);
  }
}
