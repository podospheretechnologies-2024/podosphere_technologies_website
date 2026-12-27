import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { mediaService } from '@/modules/social/server/media/media.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const altSchema = z.object({
  alt: z.string().trim().max(500, 'The description can have at most 500 characters'),
});

/** The description of a picture for people who cannot see it (alt text). */
export async function PATCH(request: NextRequest, ctx: RouteContext<'/api/social/media/[id]'>) {
  try {
    const { id } = await ctx.params;
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { alt } = altSchema.parse(await request.json());
    return Response.json(await mediaService.setAlt(scope, id, alt));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: NextRequest, ctx: RouteContext<'/api/social/media/[id]'>) {
  try {
    const { id } = await ctx.params;
    const scope = await getClientScope('draft');
    await mediaService.remove(scope, id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
