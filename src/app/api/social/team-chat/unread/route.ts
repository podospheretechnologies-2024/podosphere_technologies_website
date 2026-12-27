import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { chatClientScope, teamUser } from '@/modules/social/server/team-chat/team-access';
import { teamChatService } from '@/modules/social/server/team-chat/team-chat.service';
import { teamNotesService } from '@/modules/social/server/team-chat/team-notes.service';
import type { ChatUnread } from '@/modules/social/types/team-chat';
import { getAccess } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** Number on the Chat menu entry. */
export async function GET() {
  try {
    const [access, scope] = await Promise.all([getAccess(), chatClientScope()]);
    const user = teamUser(access);
    const [clients, team, noteMentions] = await Promise.all([
      clientChatService.unreadForAgency(scope, user.id),
      teamChatService.unread(user),
      teamNotesService.mentions(user, scope),
    ]);
    const notes = noteMentions.reduce((sum, { count }) => sum + count, 0);
    return Response.json({ total: clients + team + notes } satisfies ChatUnread);
  } catch (error) {
    return errorResponse(error);
  }
}
