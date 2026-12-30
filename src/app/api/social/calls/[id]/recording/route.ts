import type { NextRequest } from 'next/server';
import { privateFileResponse } from '@/modules/social/server/storage/private-file-response';
import { whatsappCallService } from '@/modules/social/server/whatsapp/whatsapp-call.service';
import { requireRole } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/social/calls/[id]/recording'>;

/** The sound of a call, for whoever may see its chat. It has no public address. */
export async function GET(request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { key, mimeType, startedAt } = await whatsappCallService.recording(id);
    const name = `call-${startedAt.toISOString().slice(0, 10)}.${key.split('.').at(-1)}`;
    return await privateFileResponse(
      { key, mimeType, name, plainName: name },
      { range: request.headers.get('range') }
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Removes the recording, and the transcript and the summary with it. Owners and admins only. */
export async function DELETE(_request: NextRequest, ctx: Context) {
  try {
    await requireRole('ADMIN');
    const { id } = await ctx.params;
    await whatsappCallService.deleteFiles(id);
    await logAudit({
      action: 'whatsapp_calls.recording_deleted',
      targetType: 'WhatsAppCall',
      targetId: id,
    });
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
