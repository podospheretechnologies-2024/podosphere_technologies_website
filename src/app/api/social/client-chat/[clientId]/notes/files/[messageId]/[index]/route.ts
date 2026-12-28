import type { NextRequest } from 'next/server';
import { teamUser } from '@/modules/social/server/team-chat/team-access';
import { teamNotesService } from '@/modules/social/server/team-chat/team-notes.service';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/social/client-chat/[clientId]/notes/files/[messageId]/[index]'>;

/** Agency: one file from the team's private notes. The client portal has no way to it. */
export async function GET(_request: NextRequest, ctx: Context) {
  try {
    const { clientId, messageId, index } = await ctx.params;
    const access = await requireClient(clientId, 'inbox');
    return await teamNotesService.file(
      teamUser(access),
      { organizationId: access.organization.id, customerId: clientId },
      messageId,
      index
    );
  } catch (error) {
    return errorResponse(error);
  }
}
