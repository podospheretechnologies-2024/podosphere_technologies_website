import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { postSalesSettingsSchema } from '@/modules/social/server/post-sales/post-sales.schema';
import { postSalesService } from '@/modules/social/server/post-sales/post-sales.service';

/** "Track sales from post links". Changes the links in published posts, so it needs the approve right. */
export async function PUT(request: NextRequest) {
  try {
    const { gc } = await growthRequest('approve');
    const { postLinkTracking } = postSalesSettingsSchema.parse(await request.json());
    await postSalesService.setLinkTracking(gc, postLinkTracking);
    return Response.json({ postLinkTracking });
  } catch (error) {
    return errorResponse(error);
  }
}
