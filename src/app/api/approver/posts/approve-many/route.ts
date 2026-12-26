import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { approvalService } from '@/modules/social/server/approvals/approval.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

const APPROVE_MANY_MAX = 30;

const bodySchema = z.object({
  posts: z
    // `version` is what the client had on screen; a post that changed since is refused.
    .array(z.object({ group: z.string().min(1).max(64), version: z.string().min(1).max(64) }))
    .min(1, 'Pick at least one post')
    .max(APPROVE_MANY_MAX, `Approve at most ${APPROVE_MANY_MAX} posts at once`),
});

/** The client approves several posts of their own. Organization and client come from the session. */
export async function POST(request: NextRequest) {
  try {
    const session = await requirePortalTab('content', 'act');
    const { posts } = bodySchema.parse(await request.json());
    return Response.json(await approvalService.portalApproveMany(session, posts));
  } catch (error) {
    return errorResponse(error);
  }
}
