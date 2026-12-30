import type { NextRequest } from 'next/server';
import { declineCallSchema } from '@/modules/social/server/whatsapp/whatsapp-call.schema';
import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { errorResponse } from '@/shared/server/http-error';

/** Stops ringing for this person, or turns the caller away. */
export async function POST(
  request: NextRequest,
  ctx: RouteContext<'/api/social/calls/[id]/decline'>
) {
  try {
    const { id } = await ctx.params;
    const { all } = declineCallSchema.parse(await request.json());
    await whatsappCallService.decline(id, all);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
