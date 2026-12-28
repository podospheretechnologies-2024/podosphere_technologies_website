import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { createCollabSchema } from '@/modules/social/server/creators/creators.schema';
import { creatorsService } from '@/modules/social/server/creators/creators.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import type { CreatorsPanel } from '@/modules/social/types/creators';

/** The creators of this client: stages, deliverables, codes and the orders they brought. */
export async function GET() {
  try {
    const { gc, canDraft, canReview, isAdmin } = await growthRequest('view');
    return Response.json({
      ...(await creatorsService.panel(gc, { canDraft, isAdmin })),
      canEdit: canDraft,
      canApprove: canReview,
      isAdmin,
    } satisfies CreatorsPanel);
  } catch (error) {
    return errorResponse(error);
  }
}

/** A new collaboration, with a new creator or one the agency already knows. */
export async function POST(request: NextRequest) {
  try {
    const { gc, userId } = await growthRequest('draft');
    const body = createCollabSchema.parse(await request.json());
    return Response.json(await creatorsService.create(gc, body, userId), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
