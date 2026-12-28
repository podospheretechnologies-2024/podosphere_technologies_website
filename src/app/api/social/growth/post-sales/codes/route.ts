import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { postCodeSchema } from '@/modules/social/server/post-sales/post-sales.schema';
import { postSalesService } from '@/modules/social/server/post-sales/post-sales.service';

/** Orders with this coupon code count for the post. */
export async function POST(request: NextRequest) {
  try {
    const { gc } = await growthRequest('draft');
    const body = postCodeSchema.parse(await request.json());
    return Response.json(await postSalesService.addCode(gc, body), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
