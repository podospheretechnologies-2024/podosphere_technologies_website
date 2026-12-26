import { inboxService } from '@/modules/social/server/inbox/inbox.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Counts for the inbox tabs and the labels in use. */
export async function GET() {
  try {
    const scope = await getClientScope('inbox');
    const { user } = await getAccess();
    return Response.json(await inboxService.summary(scope, user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
