import type { NextRequest } from 'next/server';
import { requireAutoOwner } from '@/modules/social/server/inbox/inbox-auto-admin.service';
import { whatsappCallSettingsService } from '@/modules/social/server/whatsapp/whatsapp-call-settings.service';
import { checkCallNumberSchema } from '@/modules/social/server/whatsapp/whatsapp-call.schema';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Asks Meta whether a number can take calls. Changes nothing there. */
export async function POST(request: NextRequest) {
  try {
    await requireRole('ADMIN');
    const owner = await requireAutoOwner(await getClientScope('inbox'));
    const { numberId } = checkCallNumberSchema.parse(await request.json());
    return Response.json(await whatsappCallSettingsService.check(owner, numberId));
  } catch (error) {
    return errorResponse(error);
  }
}
