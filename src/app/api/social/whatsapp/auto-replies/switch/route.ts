import type { NextRequest } from 'next/server';
import { switchWhatsAppAutoRepliesSchema } from '@/modules/social/server/whatsapp/auto-reply.schema';
import { autoReplyService } from '@/modules/social/server/whatsapp/auto-reply.service';
import { requireRole } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** The picked client's switch for keyword replies. */
export async function GET() {
  try {
    return Response.json(await autoReplyService.getSwitch(await getClientScope('inbox')));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Admin only: lets the client's keyword rules answer real people, or stops them. */
export async function PUT(request: NextRequest) {
  try {
    await requireRole('ADMIN');
    const scope = await getClientScope('inbox');
    const { enabled } = switchWhatsAppAutoRepliesSchema.parse(await request.json());
    const { changed, ...state } = await autoReplyService.setSwitch(scope, enabled);
    if (changed) {
      await logAudit({
        action: enabled ? 'whatsapp_auto_reply.on' : 'whatsapp_auto_reply.off',
        targetType: 'SocialCustomer',
        targetId: state.clientId,
      });
    }
    return Response.json(state);
  } catch (error) {
    return errorResponse(error);
  }
}
