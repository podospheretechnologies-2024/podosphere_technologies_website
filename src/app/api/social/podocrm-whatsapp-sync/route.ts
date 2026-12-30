import type { NextRequest } from 'next/server';
import { podoCrmChatsService } from '@/modules/social/server/podocrm/podocrm-chats.service';
import {
  podoCrmChatClientSchema,
  podoCrmLeadScopeSchema,
  podoCrmWhatsAppLinkSchema,
} from '@/modules/social/server/podocrm/podocrm-whatsapp-sync.schema';
import { podoCrmWhatsAppSyncService } from '@/modules/social/server/podocrm/podocrm-whatsapp-sync.service';
import { getCurrentOrganization } from '@/shared/server/current-organization';
import { requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

export async function GET() {
  try {
    const organization = await getCurrentOrganization();
    await requireRole('ADMIN');
    return Response.json(await podoCrmWhatsAppSyncService.getStatus(organization.id));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const organization = await getCurrentOrganization();
    await requireRole('ADMIN');
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

    if (body.action === 'sync-history') {
      return Response.json(await podoCrmWhatsAppSyncService.syncHistory(organization.id));
    }

    const parsed = podoCrmWhatsAppLinkSchema.parse(body);
    return Response.json(await podoCrmWhatsAppSyncService.link(organization.id, parsed.code));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const organization = await getCurrentOrganization();
    await requireRole('ADMIN');
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if ('chatClientId' in body) {
      const { chatClientId } = podoCrmChatClientSchema.parse(body);
      return Response.json(await podoCrmChatsService.setChatClient(organization.id, chatClientId));
    }
    const { leadScope } = podoCrmLeadScopeSchema.parse(body);
    return Response.json(await podoCrmWhatsAppSyncService.setLeadScope(organization.id, leadScope));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE() {
  try {
    const organization = await getCurrentOrganization();
    await requireRole('ADMIN');
    await podoCrmChatsService.switchOff(organization.id);
    await podoCrmWhatsAppSyncService.unlink(organization.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
