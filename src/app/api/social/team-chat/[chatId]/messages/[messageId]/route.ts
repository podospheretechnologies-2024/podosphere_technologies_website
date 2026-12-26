import type { NextRequest } from 'next/server';
import { teamUser } from '@/modules/social/server/team-chat/team-access';
import { teamChatService } from '@/modules/social/server/team-chat/team-chat.service';
import { getAccess } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { errorResponse } from '@/shared/server/http-error';

/** Take back an own message. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ chatId: string; messageId: string }> }
) {
  try {
    const { chatId, messageId } = await params;
    await teamChatService.removeMessage(teamUser(await getAccess()), chatId, messageId);
    await logAudit({
      action: 'team_chat.remove_message',
      targetType: 'SocialTeamMessage',
      targetId: messageId,
      metadata: { chatId },
    });
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
