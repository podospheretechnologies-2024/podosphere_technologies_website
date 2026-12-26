import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { shopifyService } from '@/modules/social/server/growth/shopify.service';

export async function GET() {
  try {
    const { gc } = await growthRequest('view');
    return Response.json(await shopifyService.insights(gc.organizationId, gc.customerId));
  } catch (error) {
    return errorResponse(error);
  }
}
