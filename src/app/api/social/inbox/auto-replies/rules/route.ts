import type { NextRequest } from 'next/server';
import {
  inboxAutoAdminService,
  requireAutoOwner,
} from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { saveInboxAutoRuleSchema } from '@/modules/social/server/inbox/inbox-auto.schema';
import { requireRole } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

export async function POST(request: NextRequest) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const body = saveInboxAutoRuleSchema.parse(await request.json());
    const rule = await inboxAutoAdminService.createRule(owner, body);
    await logAudit({
      action: 'inbox_auto_reply.rule_create',
      targetType: 'SocialInboxAutoRule',
      targetId: rule.id,
      metadata: { customerId: owner.customerId, name: rule.name },
    });
    return Response.json(rule, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
