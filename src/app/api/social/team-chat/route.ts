import type { NextRequest } from 'next/server';
import { chatClientScope, teamUser } from '@/modules/social/server/team-chat/team-access';
import { createTeamChatSchema } from '@/modules/social/server/team-chat/team-chat.schema';
import { teamChatService } from '@/modules/social/server/team-chat/team-chat.service';
import { teamNotesService } from '@/modules/social/server/team-chat/team-notes.service';
import type { TeamChatOverview } from '@/modules/social/types/team-chat';
import { getAccess } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { errorResponse } from '@/shared/server/http-error';

/** The signed-in person's direct chats and groups, their team, and mentions in client notes. */
export async function GET() {
  try {
    const [access, scope] = await Promise.all([getAccess(), chatClientScope()]);
    const user = teamUser(access);
    const [overview, noteMentions] = await Promise.all([
      teamChatService.overview(user),
      teamNotesService.mentions(user, scope),
    ]);
    return Response.json({ ...overview, noteMentions } satisfies TeamChatOverview);
  } catch (error) {
    return errorResponse(error);
  }
}

/** Open the chat with one teammate, or make a group. */
export async function POST(request: NextRequest) {
  try {
    const user = teamUser(await getAccess());
    const body = createTeamChatSchema.parse(await request.json());
    const id = await teamChatService.create(user, body);
    await logAudit({
      action: 'team_chat.open',
      targetType: 'SocialTeamChat',
      targetId: id,
      metadata: { kind: body.kind },
    });
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
