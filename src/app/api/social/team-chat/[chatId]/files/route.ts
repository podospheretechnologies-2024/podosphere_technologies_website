import type { NextRequest } from 'next/server';
import { readChatUpload } from '@/modules/social/server/client-chat/chat-upload-request';
import { teamUser } from '@/modules/social/server/team-chat/team-access';
import { teamChatService } from '@/modules/social/server/team-chat/team-chat.service';
import { getAccess } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** Store one file for the next message in this chat. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
) {
  try {
    const { chatId } = await params;
    const user = teamUser(await getAccess());
    const file = await teamChatService.upload(user, chatId, readChatUpload(request));
    return Response.json(file, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
