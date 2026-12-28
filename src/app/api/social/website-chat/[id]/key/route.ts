import { requireAutoOwner } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { websiteAdminService } from '@/modules/social/server/website-chat/website-admin.service';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** Admin only: a new key. The old one stops at once. */
export async function POST(_request: Request, ctx: Context) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const { id } = await ctx.params;
    return Response.json(await websiteAdminService.newKey(owner, id));
  } catch (error) {
    return errorResponse(error);
  }
}
