import type { NextRequest } from 'next/server';
import { readChatUpload } from '@/modules/social/server/client-chat/chat-upload-request';
import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** Agency: store one file for the next message to this client. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const { clientId } = await params;
    const access = await requireClient(clientId, 'inbox');
    const file = await clientChatService.uploadForAgency(
      { organizationId: access.organization.id, customerId: clientId },
      readChatUpload(request)
    );
    return Response.json(file, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
