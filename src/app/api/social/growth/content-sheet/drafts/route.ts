import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { contentSheetDraftsService } from '@/modules/social/server/growth/content-sheet-drafts.service';

/** Makes Calendar drafts now from this client's content sheet. Nothing is scheduled or published. */
export async function POST() {
  try {
    const { gc } = await growthRequest('approve');
    return Response.json(await contentSheetDraftsService.run(gc, { refresh: true }));
  } catch (error) {
    return errorResponse(error);
  }
}
