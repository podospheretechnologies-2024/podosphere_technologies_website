import type { NextRequest } from 'next/server';
import { closeMessageSchema, messageSchema } from '@/modules/social/server/ai-team/team.schema';
import { teamService } from '@/modules/social/server/ai-team/team.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Writes a message for the client. It sends nothing. */
export async function POST(request: NextRequest) {
  try {
    const body = messageSchema.parse(await request.json());
    // A reply is written from the client's chat, so it needs the right to read that chat.
    const scope = await getClientScope(
      body.kind === 'reply' ? 'inbox' : 'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    await teamService.writeMessage(scope, body, user.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}

/** The message is sent now or is not needed any more; or that did not work after all. */
export async function PATCH(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const body = closeMessageSchema.parse(await request.json());
    return Response.json(await teamService.closeMessage(scope, body, user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
