import type { NextRequest } from 'next/server';
import { callChatSchema } from '@/modules/social/server/whatsapp/whatsapp-call.schema';
import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { errorResponse } from '@/shared/server/http-error';

/** Whether the person of a chat can be called now. Asks Meta. */
export async function GET(request: NextRequest) {
  try {
    const { conversationId } = callChatSchema.parse({
      conversationId: request.nextUrl.searchParams.get('conversationId'),
    });
    return Response.json(await whatsappCallService.permission(conversationId));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Sends them the question whether this number may call them. */
export async function POST(request: NextRequest) {
  try {
    const { conversationId } = callChatSchema.parse(await request.json());
    await whatsappCallService.askPermission(conversationId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
