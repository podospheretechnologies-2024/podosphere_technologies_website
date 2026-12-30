import type { NextRequest } from 'next/server';
import { getCurrentUser } from '@/modules/auth/server/session';
import { podoCrmChatsService } from '@/modules/social/server/podocrm/podocrm-chats.service';
import { crmReplySchema } from '@/modules/social/server/podocrm/podocrm-whatsapp-sync.schema';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Answers a chat that PodoCRM brings; every other chat is answered through `whatsapp/messages`. */
export async function POST(
  request: NextRequest,
  ctx: RouteContext<'/api/social/whatsapp/conversations/[id]/reply'>
) {
  try {
    const scope = await getClientScope('inbox');
    const [user, { id }] = await Promise.all([getCurrentUser(), ctx.params]);
    const { text } = crmReplySchema.parse(await request.json().catch(() => ({})));
    return Response.json(
      await podoCrmChatsService.reply(scope, id, text, user?.name ?? user?.email ?? null),
      { status: 201 }
    );
  } catch (error) {
    return errorResponse(error);
  }
}
