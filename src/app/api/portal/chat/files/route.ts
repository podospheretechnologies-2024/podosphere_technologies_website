import type { NextRequest } from 'next/server';
import { readChatUpload } from '@/modules/social/server/client-chat/chat-upload-request';
import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

/** Client portal: store one file for the next message. */
export async function POST(request: NextRequest) {
  try {
    const session = await requirePortalTab('chat', 'act');
    const file = await clientChatService.uploadForPortal(session, readChatUpload(request));
    return Response.json(file, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
