import type { NextRequest } from 'next/server';
import { POST_HELPER_MAX_FILE_BYTES } from '@/modules/social/config/post-helper';
import { postHelperService } from '@/modules/social/server/ai/post-helper.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse, HttpError } from '@/shared/server/http-error';

function draftScope(request: NextRequest) {
  return getClientScope('draft', request.nextUrl.searchParams.get('client') ?? undefined);
}

/** The posts that wait for suggestions, as a file for an assistant outside the app. */
export async function GET(request: NextRequest) {
  try {
    const work = await postHelperService.work(await draftScope(request));
    const day = work.made_at.slice(0, 10);
    return new Response(JSON.stringify(work, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="podo-social-work-${day}.json"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/** The answers file. Stored as suggestions only; no post changes. */
export async function POST(request: NextRequest) {
  try {
    const scope = await draftScope(request);
    if (Number(request.headers.get('content-length') ?? 0) > POST_HELPER_MAX_FILE_BYTES) {
      throw new HttpError(413, 'The file is larger than 1 MB.');
    }
    return Response.json(await postHelperService.applyAnswers(scope, await request.text()));
  } catch (error) {
    return errorResponse(error);
  }
}
