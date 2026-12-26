import type { NextRequest } from 'next/server';
import { sendChatSchema } from '@/modules/social/server/client-chat/client-chat.schema';
import { clientChatService } from '@/modules/social/server/client-chat/client-chat.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

/** Client portal: newest messages of the client's own chat, or older ones (`?before=`). */
export async function GET(request: NextRequest) {
  try {
    const session = await requirePortalTab('chat', 'view');
    const before = request.nextUrl.searchParams.get('before');
    return Response.json(await clientChatService.listForPortal(session, before));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Client portal: write to the agency. */
export async function POST(request: NextRequest) {
  try {
    const session = await requirePortalTab('chat', 'act');
    const body = sendChatSchema.parse(await request.json());
    const message = await clientChatService.sendFromPortal(session, body);
    return Response.json({ message }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
