import type { NextRequest } from 'next/server';
import { reelStudyService } from '@/modules/social/server/research/reels/study.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** The private copy, for people who may see this client. */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'view',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    return await reelStudyService.video(scope, (await params).id, request.headers.get('range'));
  } catch (error) {
    return errorResponse(error);
  }
}
