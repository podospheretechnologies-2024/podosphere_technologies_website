import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { draftFromDeliverable } from '@/modules/social/server/creators/creator-draft.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';

/** A Calendar draft with the creator's file. Needs their permission; nothing is scheduled. */
export async function POST(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/growth/creators/deliverables/[id]/draft'>
) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('draft');
    return Response.json(await draftFromDeliverable(gc, id), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
