import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Agency: clients in scope with their last chat message and unread count. */
export async function GET() {
  try {
    const [scope, access] = await Promise.all([getClientScope('inbox'), getAccess()]);
    return Response.json(await clientChatService.listForAgency(scope, access.user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
