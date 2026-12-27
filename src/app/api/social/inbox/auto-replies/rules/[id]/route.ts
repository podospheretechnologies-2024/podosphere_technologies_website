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

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: NextRequest, ctx: Context) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const { id } = await ctx.params;
    const body = saveInboxAutoRuleSchema.parse(await request.json());
    const rule = await inboxAutoAdminService.updateRule(owner, id, body);
    await logAudit({
      action: 'inbox_auto_reply.rule_update',
      targetType: 'SocialInboxAutoRule',
      targetId: id,
      metadata: { customerId: owner.customerId, name: rule.name, active: rule.active },
    });
    return Response.json(rule);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: Request, ctx: Context) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const { id } = await ctx.params;
    await inboxAutoAdminService.removeRule(owner, id);
    await logAudit({
      action: 'inbox_auto_reply.rule_delete',
      targetType: 'SocialInboxAutoRule',
      targetId: id,
      metadata: { customerId: owner.customerId },
    });
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
