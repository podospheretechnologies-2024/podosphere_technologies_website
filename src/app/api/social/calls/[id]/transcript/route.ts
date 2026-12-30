import type { NextRequest } from 'next/server';
import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { errorResponse } from '@/shared/server/http-error';

/** What was said in a call, for whoever may see its chat. */
export async function GET(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/calls/[id]/transcript'>
) {
  try {
    const { id } = await ctx.params;
    return Response.json(await whatsappCallService.transcript(id));
  } catch (error) {
    return errorResponse(error);
  }
}
