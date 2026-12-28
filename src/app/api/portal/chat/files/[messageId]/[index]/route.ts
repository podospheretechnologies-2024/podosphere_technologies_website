import type { NextRequest } from 'next/server';
import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/portal/chat/files/[messageId]/[index]'>;

/** Client portal: one file from this client's own chat. */
export async function GET(_request: NextRequest, ctx: Context) {
  try {
    const session = await requirePortalTab('chat', 'view');
    const { messageId, index } = await ctx.params;
    return await clientChatService.fileForPortal(session, messageId, index);
  } catch (error) {
    return errorResponse(error);
  }
}
