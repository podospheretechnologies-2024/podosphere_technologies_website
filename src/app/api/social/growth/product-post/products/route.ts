import type { NextRequest } from 'next/server';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { productsQuerySchema } from '@/modules/social/server/growth/product-post/product-post.schema';
import { productPostService } from '@/modules/social/server/growth/product-post/product-post.service';
import { errorResponse } from '@/shared/server/http-error';

/** One page of the client's active Shopify products. */
export async function GET(request: NextRequest) {
  try {
    const { gc } = await growthRequest('view');
    const query = productsQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return Response.json(await productPostService.products(gc.scope, query));
  } catch (error) {
    return errorResponse(error);
  }
}
