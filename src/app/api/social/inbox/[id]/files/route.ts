import type { NextRequest } from 'next/server';
import { readChatUpload } from '@/modules/social/server/client-chat/chat-upload-request';
import { inboxService } from '@/modules/social/server/inbox/inbox.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Stores one photo, video or PDF for the next reply in this chat. Same right as the reply. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const scope = await getClientScope('inbox');
    const { id } = await ctx.params;
    const file = await inboxService.uploadFile(scope, id, readChatUpload(request));
    return Response.json(file, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
