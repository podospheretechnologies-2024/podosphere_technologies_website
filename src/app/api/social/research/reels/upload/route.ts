import type { NextRequest } from 'next/server';
import { uploadFileNameSchema } from '@/modules/social/server/media/media.schema';
import { reelStudyService } from '@/modules/social/server/research/reels/study.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse, HttpError } from '@/shared/server/http-error';

function readHeader(request: NextRequest, name: string): string {
  try {
    return decodeURIComponent(request.headers.get(name) ?? '');
  } catch {
    throw new HttpError(400, 'The name of this file cannot be read. Give it another name.');
  }
}

/** The raw file is the request body, so a big video goes straight to disk. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const study = await reelStudyService.upload(
      scope,
      {
        fileName: uploadFileNameSchema.parse(readHeader(request, 'x-file-name')),
        body: request.body,
        declaredSize: Number(request.headers.get('content-length')) || undefined,
        link: readHeader(request, 'x-reel-link') || undefined,
      },
      user.id
    );
    return Response.json(study, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
