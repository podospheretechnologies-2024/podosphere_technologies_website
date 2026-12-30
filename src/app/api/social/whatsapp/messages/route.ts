import type { NextRequest } from 'next/server';
import { getCurrentUser } from '@/modules/auth/server/session';
import {
  sendWhatsAppSchema,
  whatsAppReplyToSchema,
} from '@/modules/social/server/whatsapp/whatsapp.schema';
import { whatsappService } from '@/modules/social/server/whatsapp/whatsapp.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

// Sends one text or template message from the business number.
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope('inbox');
    const user = await getCurrentUser();
    const body = await request.json();
    const input = sendWhatsAppSchema.parse(body);
    const { conversationId } = whatsAppReplyToSchema.parse(body);
    const options = { senderName: user?.name ?? user?.email ?? null };
    const sent = conversationId
      ? await whatsappService.reply(scope, conversationId, input, options)
      : await whatsappService.send(scope, input, options);
    return Response.json(sent, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
