import { websitePublicService } from '@/modules/social/server/website-chat/website-public.service';
import { withVisitor } from '@/modules/social/server/website-chat/website-route';

type Context = { params: Promise<{ id: string }> };

/** The visitor deletes the whole chat, for good. */
export function DELETE(request: Request, ctx: Context) {
  return withVisitor(request, ctx, async (_channel, visitor) => {
    await websitePublicService.remove(visitor);
    return new Response(null, { status: 204 });
  });
}
