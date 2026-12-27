import type { NextRequest } from 'next/server';
import {
  inboxAutoAdminService,
  requireAutoOwner,
} from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { saveInboxAutoSettingsSchema } from '@/modules/social/server/inbox/inbox-auto.schema';
import { getAccess, requireRole } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** The picked client's switch, rules and recent automatic answers. */
export async function GET() {
  try {
    const scope = await getClientScope('inbox');
    const { role } = await getAccess();
    return Response.json(await inboxAutoAdminService.overview(scope, role !== 'MEMBER'));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Admin only: hours, hand-over texts, and the switch that lets answers go to real people. */
export async function PUT(request: NextRequest) {
  try {
    const { user } = await requireRole('ADMIN');
    const scope = await getClientScope('inbox');
    const owner = await requireAutoOwner(scope);
    const body = saveInboxAutoSettingsSchema.parse(await request.json());
    const { settings, switched } = await inboxAutoAdminService.saveSettings(owner, body, user.id);
    await logAudit({
      action: switched ? `inbox_auto_reply.${switched}` : 'inbox_auto_reply.settings',
      targetType: 'SocialCustomer',
      targetId: owner.customerId,
      metadata: { enabled: settings.enabled },
    });
    return Response.json(await inboxAutoAdminService.overview(scope, true));
  } catch (error) {
    return errorResponse(error);
  }
}
