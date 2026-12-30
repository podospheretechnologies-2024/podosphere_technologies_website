import type { NextRequest } from 'next/server';
import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { errorResponse } from '@/shared/server/http-error';

/** Hang up. A page that closes sends this too, without a body. */
export async function POST(_request: NextRequest, ctx: RouteContext<'/api/social/calls/[id]/end'>) {
  try {
    const { id } = await ctx.params;
    await whatsappCallService.end(id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
