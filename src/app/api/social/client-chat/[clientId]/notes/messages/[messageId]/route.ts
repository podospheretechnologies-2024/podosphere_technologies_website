import type { NextRequest } from 'next/server';
import { teamUser } from '@/modules/social/server/team-chat/team-access';
import { teamNotesService } from '@/modules/social/server/team-chat/team-notes.service';
import { requireClient } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { errorResponse } from '@/shared/server/http-error';

/** Agency: take back an own team note. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ clientId: string; messageId: string }> }
) {
  try {
    const { clientId, messageId } = await params;
    const access = await requireClient(clientId, 'inbox');
    await teamNotesService.removeMessage(
      teamUser(access),
      { organizationId: access.organization.id, customerId: clientId },
      messageId
    );
    await logAudit({
      action: 'client_chat.remove_note',
      targetType: 'SocialTeamMessage',
      targetId: messageId,
      metadata: { customerId: clientId },
    });
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
