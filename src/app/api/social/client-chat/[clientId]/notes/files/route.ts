import type { NextRequest } from 'next/server';
import { readChatUpload } from '@/modules/social/server/client-chat/chat-upload-request';
import { teamUser } from '@/modules/social/server/team-chat/team-access';
import { teamNotesService } from '@/modules/social/server/team-chat/team-notes.service';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** Agency: store one file for the next team note. It cannot be sent to the client. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const { clientId } = await params;
    const access = await requireClient(clientId, 'inbox');
    const file = await teamNotesService.upload(
      teamUser(access),
      { organizationId: access.organization.id, customerId: clientId },
      readChatUpload(request)
    );
    return Response.json(file, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
