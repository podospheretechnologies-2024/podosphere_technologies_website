import type { NextRequest } from 'next/server';
import { sendChatSchema } from '@/modules/social/server/client-chat/client-chat.schema';
import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { requireClient } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ clientId: string }> };

/** Agency: newest messages of one client's chat, or older ones (`?before=`). */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { clientId } = await params;
    const access = await requireClient(clientId, 'inbox');
    const page = await clientChatService.getForAgency(
      { organizationId: access.organization.id, customerId: clientId },
      request.nextUrl.searchParams.get('before')
    );
    return Response.json({ ...page, canManagePortal: access.can('approve', clientId) });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Agency: write to the client. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { clientId } = await params;
    const access = await requireClient(clientId, 'inbox');
    const body = sendChatSchema.parse(await request.json());
    const message = await clientChatService.sendFromAgency(
      { organizationId: access.organization.id, customerId: clientId },
      { id: access.user.id, name: access.user.name },
      body
    );
    await logAudit({
      action: 'client_chat.send',
      targetType: 'SocialClientMessage',
      targetId: message.id,
      metadata: { customerId: clientId, files: message.files.length },
    });
    return Response.json({ message }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
