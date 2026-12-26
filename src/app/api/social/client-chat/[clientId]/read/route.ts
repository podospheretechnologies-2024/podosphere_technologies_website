import type { NextRequest } from 'next/server';
import { readChatSchema } from '@/modules/social/server/client-chat/client-chat.schema';
import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** Agency: this user has seen the client's chat up to `messageId`. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const { clientId } = await params;
    const access = await requireClient(clientId, 'inbox');
    const { messageId } = readChatSchema.parse(await request.json());
    await clientChatService.markReadForAgency(
      { organizationId: access.organization.id, customerId: clientId },
      access.user.id,
      messageId
    );
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
