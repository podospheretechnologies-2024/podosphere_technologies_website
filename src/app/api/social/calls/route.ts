import type { NextRequest } from 'next/server';
import { startCallSchema } from '@/modules/social/server/whatsapp/whatsapp-call.schema';
import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { errorResponse } from '@/shared/server/http-error';

/** Calls the person of a chat. Meta charges for it. */
export async function POST(request: NextRequest) {
  try {
    const { conversationId, sdp } = startCallSchema.parse(await request.json());
    return Response.json(await whatsappCallService.start(conversationId, sdp), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
