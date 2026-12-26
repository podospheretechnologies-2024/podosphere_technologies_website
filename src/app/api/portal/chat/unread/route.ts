import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

/** Client portal: number on the Chat tab. */
export async function GET() {
  try {
    const session = await requirePortalTab('chat', 'view');
    return Response.json({ unread: await clientChatService.unreadForPortal(session) });
  } catch (error) {
    return errorResponse(error);
  }
}
