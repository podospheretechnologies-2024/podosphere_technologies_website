import type { NextRequest } from 'next/server';
import { requireAutoOwner } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { websiteAdminService } from '@/modules/social/server/website-chat/website-admin.service';
import { updateWebsiteChannelSchema } from '@/modules/social/server/website-chat/website-chat.schema';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** Admin only: the name, the address, and the switch that lets visitors write. */
export async function PATCH(request: NextRequest, ctx: Context) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const { id } = await ctx.params;
    const body = updateWebsiteChannelSchema.parse(await request.json());
    return Response.json(await websiteAdminService.update(owner, id, body));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: Request, ctx: Context) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const { id } = await ctx.params;
    await websiteAdminService.remove(owner, id);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
