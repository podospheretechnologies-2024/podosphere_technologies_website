import type { NextRequest } from 'next/server';
import {
  inboxBulkSchema,
  updateInboxThreads,
} from '@/modules/social/server/inbox/inbox-bulk.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** One team change (close, read, assign, label) on many chats at once. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope('inbox');
    const body = inboxBulkSchema.parse(await request.json());
    return Response.json(await updateInboxThreads(scope, body));
  } catch (error) {
    return errorResponse(error);
  }
}
