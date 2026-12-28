import type { NextRequest } from 'next/server';
import {
  postHelperService,
  suggestPostSchema,
} from '@/modules/social/server/ai/post-helper.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** For the client of the post (`?client=`), else the selected one. Same permission as drafts. */
function draftScope(request: NextRequest) {
  return getClientScope('draft', request.nextUrl.searchParams.get('client') ?? undefined);
}

/** `?group=` gives the suggestions of that post; `?overview=1` counts the posts that wait. */
export async function GET(request: NextRequest) {
  try {
    const scope = await draftScope(request);
    const { searchParams } = request.nextUrl;
    return Response.json(
      searchParams.has('overview')
        ? await postHelperService.overview(scope)
        : await postHelperService.state(scope, searchParams.get('group'))
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Asks the AI now. Changes no post. */
export async function POST(request: NextRequest) {
  try {
    const scope = await draftScope(request);
    const body = suggestPostSchema.parse(await request.json());
    return Response.json(await postHelperService.suggest(scope, body));
  } catch (error) {
    return errorResponse(error);
  }
}
