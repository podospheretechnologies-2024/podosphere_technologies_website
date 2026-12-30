import type { NextRequest } from 'next/server';
import { requireAutoOwner } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { whatsappCallSettingsService } from '@/modules/social/server/whatsapp/whatsapp-call-settings.service';
import { saveCallSettingsSchema } from '@/modules/social/server/whatsapp/whatsapp-call.schema';
import { requireRole } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** The picked client's numbers, and whether their calls come here. */
export async function GET() {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    return Response.json(await whatsappCallSettingsService.list(owner));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const { numberId, enabled } = saveCallSettingsSchema.parse(await request.json());
    await whatsappCallSettingsService.setEnabled(owner, numberId, enabled);
    await logAudit({
      action: 'whatsapp_calls.settings',
      targetType: 'SocialWhatsAppConnection',
      targetId: numberId,
      metadata: { enabled },
    });
    return Response.json(await whatsappCallSettingsService.list(owner));
  } catch (error) {
    return errorResponse(error);
  }
}
