import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { SEND_TO_CLIENT_MAX } from '@/modules/social/config/posts';
import { sendManyToClient } from '@/modules/social/server/approvals/send-many.service';
import { requireClient } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

const bodySchema = z.object({
  customerId: z.string().min(1).max(64),
  groups: z
    .array(z.string().min(1).max(64))
    .min(1, 'Pick at least one post')
    .max(SEND_TO_CLIENT_MAX, `Send at most ${SEND_TO_CLIENT_MAX} posts at once`),
  /** Left out, nothing is sent: the answer says which posts can go, for the confirm step. */
  send: z.boolean().default(false),
});

/** Sends several drafts of one client to that client. Needs the approve right on that client. */
export async function POST(request: NextRequest) {
  try {
    const { customerId, groups, send } = bodySchema.parse(await request.json());
    const { organization, user } = await requireClient(customerId, 'approve');
    return Response.json(
      await sendManyToClient(organization.id, customerId, groups, { send, byUserId: user.id })
    );
  } catch (error) {
    return errorResponse(error);
  }
}
