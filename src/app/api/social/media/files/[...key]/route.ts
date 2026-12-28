import type { NextRequest } from 'next/server';
import { MEDIA_COPY_WIDTHS } from '@/modules/social/config/media';
import { createLocalFileResponse } from '@/modules/social/server/storage/local-file-response';

export async function GET(
  request: NextRequest,
  ctx: RouteContext<'/api/social/media/files/[...key]'>
) {
  const { key } = await ctx.params;
  const wanted = request.nextUrl.searchParams.get('w');
  const width = MEDIA_COPY_WIDTHS.find((entry) => String(entry) === wanted);
  return createLocalFileResponse(key.join('/'), request.headers.get('range'), width);
}
