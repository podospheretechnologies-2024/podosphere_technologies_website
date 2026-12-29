import type { NextRequest } from 'next/server';
import {
  listMediaQuerySchema,
  uploadFileNameSchema,
  uploadFormatSchema,
} from '@/modules/social/server/media/media.schema';
import { mediaService } from '@/modules/social/server/media/media.service';
import { DRAFT_WORK } from '@/modules/social/server/posts/post-access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope('view');
    const query = listMediaQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return Response.json(await mediaService.list(scope, query));
  } catch (error) {
    return errorResponse(error);
  }
}

// The raw file is sent as the request body so large videos are streamed to
// storage instead of being buffered in memory.
export async function POST(request: NextRequest) {
  try {
    // PS-24: under "All clients" the uploader can tag the file to one client (access-checked).
    const forClient = request.headers.get('x-client-id')?.trim() || undefined;
    let scope = await getClientScope(DRAFT_WORK, forClient);
    // An edited video belongs where the video it was made from belongs.
    const sourceId = request.headers.get('x-source-media-id')?.trim();
    const source = sourceId ? await mediaService.source(scope, sourceId) : null;
    if (source?.customerId) scope = await getClientScope(DRAFT_WORK, source.customerId);
    const fileName = uploadFileNameSchema.parse(
      decodeURIComponent(request.headers.get('x-file-name') ?? '')
    );
    const format = uploadFormatSchema.parse(request.headers.get('x-media-format') ?? undefined);
    const declaredSize = Number(request.headers.get('content-length')) || undefined;

    const media = await mediaService.upload({
      scope,
      fileName,
      body: request.body,
      declaredSize,
      format,
      aiGenerated: source?.aiGenerated,
      alt: source?.alt,
    });

    return Response.json(media, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
