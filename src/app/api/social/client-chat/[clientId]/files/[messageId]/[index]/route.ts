import type { NextRequest } from 'next/server';
import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/social/client-chat/[clientId]/files/[messageId]/[index]'>;

/** Agency: one file from the chat with this client. */
export async function GET(_request: NextRequest, ctx: Context) {
  try {
    const { clientId, messageId, index } = await ctx.params;
    const access = await requireClient(clientId, 'inbox');
    return await clientChatService.fileForAgency(
      { organizationId: access.organization.id, customerId: clientId },
      messageId,
      index
    );
  } catch (error) {
    return errorResponse(error);
  }
}
