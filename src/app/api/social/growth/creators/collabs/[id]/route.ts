import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { creatorRemovalService } from '@/modules/social/server/creators/creator-removal.service';
import { updateCollabSchema } from '@/modules/social/server/creators/creators.schema';
import { creatorsService } from '@/modules/social/server/creators/creators.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';

type Context = RouteContext<'/api/social/growth/creators/collabs/[id]'>;

/** Stage and agreement. */
export async function PATCH(request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('draft');
    const body = updateCollabSchema.parse(await request.json());
    await creatorsService.updateCollab(gc, id, body);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}

/** ?files=1 also takes the creator's files out of the library. */
export async function DELETE(request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('approve');
    const files = new URL(request.url).searchParams.get('files') === '1';
    await creatorRemovalService.removeCollab(gc, id, { files });
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
