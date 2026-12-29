import type { NextRequest } from 'next/server';
import {
  reelStudyService,
  versionSchema,
} from '@/modules/social/server/research/reels/study.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** Writes our own version. Costs AI credit, so only a press of the button comes here. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const body = versionSchema.parse(await request.json());
    await reelStudyService.startVersion(scope, (await params).id, body, user.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Takes it out of the work file. */
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    await reelStudyService.stopVersion(scope, (await params).id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
