import type { NextRequest } from 'next/server';
import { requireAutoOwner } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { whatsappCallSettingsService } from '@/modules/social/server/whatsapp/whatsapp-call-settings.service';
import { switchCallingAtMetaSchema } from '@/modules/social/server/whatsapp/whatsapp-call.schema';
import { requireRole } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Meta's own switch for a number: whether customers see a call button. */
export async function POST(request: NextRequest) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const { numberId, on } = switchCallingAtMetaSchema.parse(await request.json());
    const check = await whatsappCallSettingsService.switchAtMeta(owner, numberId, on);
    await logAudit({
      action: 'whatsapp_calls.meta',
      targetType: 'SocialWhatsAppConnection',
      targetId: numberId,
      metadata: { on },
    });
    return Response.json(check);
  } catch (error) {
    return errorResponse(error);
  }
}
