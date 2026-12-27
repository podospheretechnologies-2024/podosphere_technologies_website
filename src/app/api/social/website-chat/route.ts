import type { NextRequest } from 'next/server';
import { requireAutoOwner } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { websiteAdminService } from '@/modules/social/server/website-chat/website-admin.service';
import { saveWebsiteChannelSchema } from '@/modules/social/server/website-chat/website-chat.schema';
import { getAccess, requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** The picked client's websites. Never holds a key. */
export async function GET() {
  try {
    const scope = await getClientScope('inbox');
    const { role } = await getAccess();
    return Response.json(await websiteAdminService.list(scope, role !== 'MEMBER'));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Admin only. The answer is the only place the key is ever shown. */
export async function POST(request: NextRequest) {
  try {
    const { user } = await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const body = saveWebsiteChannelSchema.parse(await request.json());
    return Response.json(await websiteAdminService.create(owner, body, user.id), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
