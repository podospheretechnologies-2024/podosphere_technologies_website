import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { shopifyService } from '@/modules/social/server/growth/shopify.service';

export async function GET() {
  try {
    const { gc, canSeeCustomers } = await growthRequest('view');
    const answer = await shopifyService.customers(gc.organizationId, gc.customerId, canSeeCustomers);
    // About people: no browser or proxy keeps a copy.
    return Response.json(answer, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}
