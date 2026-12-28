import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { creatorRemovalService } from '@/modules/social/server/creators/creator-removal.service';
import {
  removeCreatorSchema,
  updateCreatorSchema,
} from '@/modules/social/server/creators/creators.schema';
import { creatorsService } from '@/modules/social/server/creators/creators.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';

type Context = RouteContext<'/api/social/growth/creators/[id]'>;

/** Name, profiles and contact of the person. */
export async function PATCH(request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { gc } = await growthRequest('draft');
    const body = updateCreatorSchema.parse(await request.json());
    await creatorsService.updateCreator(gc, id, body);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}

/** The creator with everything kept for this client. ?everywhere=1 (owner, admin) ?files=1 */
export async function DELETE(request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { gc, isAdmin } = await growthRequest('approve');
    const { searchParams } = new URL(request.url);
    const options = removeCreatorSchema.parse({
      everywhere: searchParams.get('everywhere') === '1',
      files: searchParams.get('files') === '1',
    });
    await creatorRemovalService.removeCreator(gc, id, options, isAdmin);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
