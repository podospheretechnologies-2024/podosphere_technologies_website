import type { NextRequest } from 'next/server';
import { reelStudyService } from '@/modules/social/server/research/reels/study.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** Takes the reel apart. Costs AI credit, so only a press of the button comes here. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    await reelStudyService.start(scope, (await params).id, user.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
