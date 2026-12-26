import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { chatClientScope } from '@/modules/social/server/team-chat/team-access';
import { getAccess } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** Agency: clients in scope with their last chat message and unread count. */
export async function GET() {
  try {
    const [scope, access] = await Promise.all([chatClientScope(), getAccess()]);
    return Response.json(await clientChatService.listForAgency(scope, access.user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
