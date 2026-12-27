import {
  pollSchema,
  sendMessageSchema,
} from '@/modules/social/server/website-chat/website-chat.schema';
import { websitePublicService } from '@/modules/social/server/website-chat/website-public.service';
import { readBody, withVisitor } from '@/modules/social/server/website-chat/website-route';

type Context = { params: Promise<{ id: string }> };

/** Messages of this chat, both sides: the last ones, or those since `after`. */
export function GET(request: Request, ctx: Context) {
  return withVisitor(request, ctx, async (channel, visitor) => {
    const after = new URL(request.url).searchParams.get('after') || undefined;
    const query = pollSchema.parse({ after });
    return Response.json(await websitePublicService.poll(channel, visitor, query.after));
  });
}

export function POST(request: Request, ctx: Context) {
  return withVisitor(request, ctx, async (channel, visitor) => {
    const body = sendMessageSchema.parse(await readBody(request));
    const { message, repeated } = await websitePublicService.send(channel, visitor, body);
    return Response.json({ message }, { status: repeated ? 200 : 201 });
  });
}
