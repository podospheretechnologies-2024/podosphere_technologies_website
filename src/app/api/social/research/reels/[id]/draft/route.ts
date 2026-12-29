import type { NextRequest } from 'next/server';
import {
  reelDraftSchema,
  reelStudyService,
} from '@/modules/social/server/research/reels/study.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** A draft on the calendar for the team. Nothing is sent or scheduled. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const body = reelDraftSchema.parse(await request.json());
    return Response.json(
      await reelStudyService.makeDraft(scope, (await params).id, body, user.id),
      { status: 201 }
    );
  } catch (error) {
    return errorResponse(error);
  }
}
