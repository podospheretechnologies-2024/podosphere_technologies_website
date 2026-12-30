import type { NextRequest } from 'next/server';
import { chatAssignSettingsService } from '@/modules/social/server/assign/assign-settings.service';
import { orderChatAssignRulesSchema } from '@/modules/social/server/assign/assign.schema';
import { requireAutoOwner } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** The order in which rules are tried. */
export async function PUT(request: NextRequest) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const { ids } = orderChatAssignRulesSchema.parse(await request.json());
    await chatAssignSettingsService.orderRules(owner, ids);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
