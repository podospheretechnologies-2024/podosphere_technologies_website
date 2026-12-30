import type { NextRequest } from 'next/server';
import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { errorResponse } from '@/shared/server/http-error';

/** It could not be answered here after all, so it rings again. */
export async function POST(
  _request: NextRequest,
  ctx: RouteContext<'/api/social/calls/[id]/release'>
) {
  try {
    const { id } = await ctx.params;
    await whatsappCallService.release(id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
