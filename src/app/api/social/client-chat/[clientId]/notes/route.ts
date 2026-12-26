import type { NextRequest } from 'next/server';
import { teamUser } from '@/modules/social/server/team-chat/team-access';
import { sendTeamMessageSchema } from '@/modules/social/server/team-chat/team-chat.schema';
import { teamNotesService } from '@/modules/social/server/team-chat/team-notes.service';
import { requireClient } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { errorResponse } from '@/shared/server/http-error';

/** Agency: write a private team note beside this client's chat. The client never sees it. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const { clientId } = await params;
    const access = await requireClient(clientId, 'inbox');
    const body = sendTeamMessageSchema.parse(await request.json());
    const message = await teamNotesService.send(
      teamUser(access),
      { organizationId: access.organization.id, customerId: clientId },
      body
    );
    await logAudit({
      action: 'client_chat.note',
      targetType: 'SocialTeamMessage',
      targetId: message.id,
      metadata: { customerId: clientId, files: message.files.length },
    });
    return Response.json({ message }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
