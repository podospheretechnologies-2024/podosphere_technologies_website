import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { postLinkSchema } from '@/modules/social/server/post-sales/post-sales.schema';
import { postSalesService } from '@/modules/social/server/post-sales/post-sales.service';

/** A tracked link of one post, for the bio or a message. */
export async function POST(request: NextRequest) {
  try {
    const { gc } = await growthRequest('draft');
    const body = postLinkSchema.parse(await request.json());
    return Response.json(await postSalesService.createLink(gc, body));
  } catch (error) {
    return errorResponse(error);
  }
}
