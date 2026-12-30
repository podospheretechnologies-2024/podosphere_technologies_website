import type { NextRequest } from 'next/server';
import { chatAssignSettingsService } from '@/modules/social/server/assign/assign-settings.service';
import { saveChatAssignSettingsSchema } from '@/modules/social/server/assign/assign.schema';
import { requireAutoOwner } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { requireRole } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Who gets the picked client's new chats and leads. Admin only: it names the whole team. */
export async function GET() {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    return Response.json(await chatAssignSettingsService.overview(owner));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const { user } = await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const body = saveChatAssignSettingsSchema.parse(await request.json());
    const settings = await chatAssignSettingsService.saveSettings(owner, body, user.id);
    await logAudit({
      action: 'chat_assign.settings',
      targetType: 'SocialCustomer',
      targetId: owner.customerId,
      metadata: { autoAssign: settings.autoAssign, ownOnly: settings.ownOnly },
    });
    return Response.json(await chatAssignSettingsService.overview(owner));
  } catch (error) {
    return errorResponse(error);
  }
}
