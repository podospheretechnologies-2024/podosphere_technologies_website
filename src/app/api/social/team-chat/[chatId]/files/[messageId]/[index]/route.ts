import type { NextRequest } from 'next/server';
import { teamUser } from '@/modules/social/server/team-chat/team-access';
import { teamChatService } from '@/modules/social/server/team-chat/team-chat.service';
import { getAccess } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/social/team-chat/[chatId]/files/[messageId]/[index]'>;

/** One file from a direct chat or group. Members only. */
export async function GET(_request: NextRequest, ctx: Context) {
  try {
    const { chatId, messageId, index } = await ctx.params;
    const user = teamUser(await getAccess());
    return await teamChatService.file(user, chatId, messageId, index);
  } catch (error) {
    return errorResponse(error);
  }
}
