import { findChatAdSource } from '@/modules/social/server/meta-events/ad-source.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** The ad that brought the person to this chat; `source` is null when there was none. */
export async function GET(_request: Request, ctx: Context) {
  try {
    const scope = await getClientScope('inbox');
    const { id } = await ctx.params;
    return Response.json({ source: await findChatAdSource(scope, id) });
  } catch (error) {
    return errorResponse(error);
  }
}
