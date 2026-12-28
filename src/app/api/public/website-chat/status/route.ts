import { websitePublicService } from '@/modules/social/server/website-chat/website-public.service';
import { withWebsiteChannel } from '@/modules/social/server/website-chat/website-route';

/** May the website offer the team chat now, and is the team there? */
export function GET(request: Request) {
  return withWebsiteChannel(request, async (channel) =>
    Response.json(await websitePublicService.status(channel))
  );
}
