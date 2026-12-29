import type { NextRequest } from 'next/server';
import {
  addReelSchema,
  reelStudyService,
} from '@/modules/social/server/research/reels/study.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'view',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    return Response.json(await reelStudyService.overview(scope));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Adds a reel from the list or by its link. Costs no AI. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const body = addReelSchema.parse(await request.json());
    return Response.json(await reelStudyService.add(scope, body, user.id), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
