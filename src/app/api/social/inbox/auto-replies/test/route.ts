import type { NextRequest } from 'next/server';
import { inboxAutoAdminService } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { testInboxAutoSchema } from '@/modules/social/server/inbox/inbox-auto.schema';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Shows what a message would get. Sends nothing. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope('inbox');
    const input = testInboxAutoSchema.parse(await request.json());
    return Response.json(await inboxAutoAdminService.test(scope, input));
  } catch (error) {
    return errorResponse(error);
  }
}
