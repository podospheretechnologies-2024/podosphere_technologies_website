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
    const from = conversationId ? await whatsappService.replyFrom(scope, conversationId) : { scope };
    return Response.json(
      await whatsappService.send(from.scope, input, {
        senderName: user?.name ?? user?.email ?? null,
        fromPhoneNumberId: from.fromPhoneNumberId,
      }),
      { status: 201 }
    );
  } catch (error) {
    return errorResponse(error);
  }
}
