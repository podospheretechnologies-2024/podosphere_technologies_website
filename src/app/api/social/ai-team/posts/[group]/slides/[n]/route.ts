import type { NextRequest } from 'next/server';
import { teamService } from '@/modules/social/server/ai-team/team.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ group: string; n: string }> };

/** The picture of one slide, from 1. Drawn on request, so nothing is stored until it is used. */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'view',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { group, n } = await params;
    const png = await teamService.slidePicture(scope, group, Number(n));
    return new Response(new Uint8Array(png), {
      // The address has the version in it, but brand colours can change without one.
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=60' },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
