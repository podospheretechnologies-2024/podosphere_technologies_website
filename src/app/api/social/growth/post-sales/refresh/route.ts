import { errorResponse } from '@/shared/server/http-error';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { postSalesService } from '@/modules/social/server/post-sales/post-sales.service';

/** Reads the newest orders now; the worker does it every morning. */
export async function POST() {
  try {
    const { gc } = await growthRequest('draft');
    await postSalesService.refresh(gc);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
