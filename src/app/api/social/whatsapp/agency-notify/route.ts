import type { NextRequest } from 'next/server';
import {
  agencyWhatsAppService,
  saveAgencyNotifySchema,
  saveClientNotifySchema,
} from '@/modules/social/server/whatsapp/agency-whatsapp.service';
import { whatsappService } from '@/modules/social/server/whatsapp/whatsapp.service';
import { getAccess, requireClient, requireRole } from '@/shared/server/access';
import { getClientScope, listableClientIds } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope('inbox');
    const fresh = request.nextUrl.searchParams.get('fresh') === '1';
    // Not the picked client: Portal control opens any client the user may handle.
    const clientIds = listableClientIds(await getAccess(), 'inbox');
    const [agency, clients, { templates, saved }] = await Promise.all([
      agencyWhatsAppService.getAgencyNotify(scope.organizationId),
      agencyWhatsAppService.listClientNotify(scope.organizationId, clientIds),
      // Without an agency number the picker falls back to the selected client's templates.
      whatsappService
        .agencyTemplateList(scope.organizationId, { fresh })
        .catch(() => ({ templates: [], saved: null })),
    ]);
    return Response.json({ agency, clients, templates, saved });
  } catch (error) {
    return errorResponse(error);
  }
}

/** `{ customerId, … }` saves one client's reminders; without it, the agency's own templates (admins). */
export async function PUT(request: NextRequest) {
  try {
    const json = await request.json();
    if (json?.customerId) {
      const body = saveClientNotifySchema.parse(json);
      const { organization } = await requireClient(body.customerId, 'inbox');
      return Response.json(await agencyWhatsAppService.saveClientNotify(organization.id, body));
    }
    const { organization } = await requireRole('ADMIN');
    const body = saveAgencyNotifySchema.parse(json);
    return Response.json(await agencyWhatsAppService.saveAgencyNotify(organization.id, body));
  } catch (error) {
    return errorResponse(error);
  }
}
