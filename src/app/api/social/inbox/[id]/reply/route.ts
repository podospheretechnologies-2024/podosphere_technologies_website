import type { NextRequest } from 'next/server';
import { replyThreadSchema } from '@/modules/social/server/inbox/inbox.schema';
import { inboxService } from '@/modules/social/server/inbox/inbox.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, ctx: Context) {
  try {
    const scope = await getClientScope('inbox');
    const { id } = await ctx.params;
    const body = replyThreadSchema.parse(await request.json());
    const { user } = await getAccess();
    return Response.json(
      await inboxService.reply(scope, id, body.text, { as: body.as, senderName: user.name })
    );
  } catch (error) {
    return errorResponse(error);
  }
}
