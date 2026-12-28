import type { NextRequest } from 'next/server';
import { errorResponse, HttpError } from '@/shared/server/http-error';
import { campaignSlug } from '@/modules/social/lib/campaign-slug';
import { creatorRemovalService } from '@/modules/social/server/creators/creator-removal.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';

/** Everything held about the creator, as a JSON file. */
export async function GET(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/growth/creators/[id]/export'>
) {
  try {
    const { id } = await ctx.params;
    const { gc, canDraft, isAdmin } = await growthRequest('approve');
    if (!canDraft) {
      throw new HttpError(403, 'The file holds contact details, so it also needs the Draft right.');
    }
    const data = await creatorRemovalService.exportCreator(gc, id, isAdmin);
    const name = campaignSlug(data.creator.name) || 'data';
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="creator-${name}.json"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
