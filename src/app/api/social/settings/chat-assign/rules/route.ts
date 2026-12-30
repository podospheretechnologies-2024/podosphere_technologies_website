import type { NextRequest } from 'next/server';
import { chatAssignSettingsService } from '@/modules/social/server/assign/assign-settings.service';
import { saveChatAssignRuleSchema } from '@/modules/social/server/assign/assign.schema';
import { requireAutoOwner } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { requireRole } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

export async function POST(request: NextRequest) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const body = saveChatAssignRuleSchema.parse(await request.json());
    const rule = await chatAssignSettingsService.createRule(owner, body);
    await logAudit({
      action: 'chat_assign.rule_create',
      targetType: 'SocialChatAssignRule',
      targetId: rule.id,
      metadata: { customerId: owner.customerId, name: rule.name },
    });
    return Response.json(rule, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
