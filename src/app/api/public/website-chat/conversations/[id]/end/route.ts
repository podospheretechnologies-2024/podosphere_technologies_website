import { websitePublicService } from '@/modules/social/server/website-chat/website-public.service';
import { withVisitor } from '@/modules/social/server/website-chat/website-route';

type Context = { params: Promise<{ id: string }> };

/** The visitor is done: reading stays possible, writing does not. */
export function POST(request: Request, ctx: Context) {
  return withVisitor(request, ctx, async (_channel, visitor) =>
    Response.json(await websitePublicService.end(visitor))
  );
}
