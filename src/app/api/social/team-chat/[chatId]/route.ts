import type { NextRequest } from 'next/server';
import { teamUser } from '@/modules/social/server/team-chat/team-access';
import {
  sendTeamMessageSchema,
  updateTeamChatSchema,
} from '@/modules/social/server/team-chat/team-chat.schema';
import { teamChatService } from '@/modules/social/server/team-chat/team-chat.service';
import { getAccess } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ chatId: string }> };

/** Newest messages of a direct chat or group, or older ones (`?before=`). Members only. */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { chatId } = await params;
    const user = teamUser(await getAccess());
    const before = request.nextUrl.searchParams.get('before');
    return Response.json(await teamChatService.getPage(user, chatId, before));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Write a message. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { chatId } = await params;
    const user = teamUser(await getAccess());
    const body = sendTeamMessageSchema.parse(await request.json());
    const message = await teamChatService.send(user, chatId, body);
    await logAudit({
      action: 'team_chat.send',
      targetType: 'SocialTeamMessage',
      targetId: message.id,
      metadata: { chatId, files: message.files.length },
    });
    return Response.json({ message }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Rename a group, add or remove people. Group admins only. */
export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const { chatId } = await params;
    const user = teamUser(await getAccess());
    const body = updateTeamChatSchema.parse(await request.json());
    const chat = await teamChatService.update(user, chatId, body);
    await logAudit({
      action: 'team_chat.update',
      targetType: 'SocialTeamChat',
      targetId: chatId,
      metadata: { renamed: body.name !== undefined, added: body.add, removed: body.remove },
    });
    return Response.json({ chat });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Leave a group. */
export async function DELETE(_request: NextRequest, { params }: Context) {
  try {
    const { chatId } = await params;
    await teamChatService.leave(teamUser(await getAccess()), chatId);
    await logAudit({
      action: 'team_chat.leave',
      targetType: 'SocialTeamChat',
      targetId: chatId,
    });
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
