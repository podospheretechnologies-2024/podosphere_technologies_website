import { startConversationSchema } from '@/modules/social/server/website-chat/website-chat.schema';
import { websitePublicService } from '@/modules/social/server/website-chat/website-public.service';
import { readBody, withWebsiteChannel } from '@/modules/social/server/website-chat/website-route';

/** A visitor's first message. The token in the answer is the only way back into the chat. */
export function POST(request: Request) {
  return withWebsiteChannel(request, async (channel) => {
    const body = startConversationSchema.parse(await readBody(request));
    return Response.json(await websitePublicService.start(channel, body), { status: 201 });
  });
}
