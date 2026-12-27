import { websiteAdminService } from '@/modules/social/server/website-chat/website-admin.service';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** Admin only: deletes a website visitor's chat for good, when the visitor asks for it. */
export async function DELETE(_request: Request, ctx: Context) {
  try {
    await requireRole('ADMIN');
    const scope = await getClientScope('inbox');
    const { id } = await ctx.params;
    await websiteAdminService.deleteVisitorChat(scope, id);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
