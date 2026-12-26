import type { NextRequest } from 'next/server';
import { readChatSchema } from '@/modules/social/server/client-chat/client-chat.schema';
import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

/** Client portal: this login has seen the chat up to `messageId`. */
export async function POST(request: NextRequest) {
  try {
    const session = await requirePortalTab('chat', 'view');
    const { messageId } = readChatSchema.parse(await request.json());
    await clientChatService.markReadForPortal(session, messageId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
