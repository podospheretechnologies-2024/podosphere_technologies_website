import { shareOut } from '@/modules/social/server/assign/assign-share-out';
import { requireAutoOwner } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { requireRole } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Gives the open chats and leads that nobody has to the team. */
export async function POST() {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const result = await shareOut(owner);
    await logAudit({
      action: 'chat_assign.share_out',
      targetType: 'SocialCustomer',
      targetId: owner.customerId,
      metadata: { ...result },
    });
    return Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
