import type { NextRequest } from 'next/server';
import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { errorResponse } from '@/shared/server/http-error';

/** Answer was pressed: nobody else can take the call now. */
export async function POST(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/calls/[id]/claim'>
) {
  try {
    const { id } = await ctx.params;
    return Response.json(await whatsappCallService.claim(id));
  } catch (error) {
    return errorResponse(error);
  }
}
