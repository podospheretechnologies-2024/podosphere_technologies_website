import type { NextRequest } from 'next/server';
import { addNoteSchema } from '@/modules/social/server/inbox/inbox.schema';
import { inboxService } from '@/modules/social/server/inbox/inbox.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** Adds a private team note. It is never sent and never shown to the client. */
export async function POST(request: NextRequest, ctx: Context) {
  try {
    const scope = await getClientScope('inbox');
    const { user } = await getAccess();
    const { id } = await ctx.params;
    const { text } = addNoteSchema.parse(await request.json());
    return Response.json(await inboxService.addNote(scope, id, text, user), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
