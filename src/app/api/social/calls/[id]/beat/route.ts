import type { NextRequest } from 'next/server';
import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { errorResponse } from '@/shared/server/http-error';

/** The browser in the call is still there. */
export async function POST(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/calls/[id]/beat'>
) {
  try {
    const { id } = await ctx.params;
    return Response.json(await whatsappCallService.beat(id));
  } catch (error) {
    return errorResponse(error);
  }
}
