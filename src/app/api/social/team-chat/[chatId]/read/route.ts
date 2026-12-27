import type { NextRequest } from 'next/server';
import { readChatSchema } from '@/modules/social/server/client-chat/client-chat.schema';
import { teamUser } from '@/modules/social/server/team-chat/team-access';
import { teamChatService } from '@/modules/social/server/team-chat/team-chat.service';
import { getAccess } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** The signed-in person has seen this chat up to `messageId`. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
) {
  try {
    const { chatId } = await params;
    const user = teamUser(await getAccess());
    const { messageId } = readChatSchema.parse(await request.json());
    await teamChatService.markRead(user, chatId, messageId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
