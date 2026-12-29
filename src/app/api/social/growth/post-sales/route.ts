import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { postSalesQuerySchema } from '@/modules/social/server/post-sales/post-sales.schema';
import { postSalesService } from '@/modules/social/server/post-sales/post-sales.service';
import type { PostSalesPanel } from '@/modules/social/types/post-sales';

/** Which posts brought how many Shopify orders. ?days=30|60|90 */
export async function GET(request: NextRequest) {
  try {
    const { gc, canDraft, canReview } = await growthRequest('view');
    const { days } = postSalesQuerySchema.parse(
      Object.fromEntries(new URL(request.url).searchParams)
    );
    const panel = await postSalesService.panel(gc, days);
    return Response.json({
      ...panel,
      canEdit: canDraft,
      canApprove: canReview,
    } satisfies PostSalesPanel);
  } catch (error) {
    return errorResponse(error);
  }
}
