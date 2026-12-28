import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { integrationService } from '@/modules/social/server/integrations/integration.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { portalTabsService } from '@/modules/social/server/portal/portal-tabs.service';
import { errorResponse } from '@/shared/server/http-error';

const bodySchema = z.object({
  provider: z.string().min(1).max(64).optional(),
  internalIds: z.array(z.string().min(1).max(64)).min(1, 'Tick at least one account').max(100),
});

/** Client portal: save the ticked accounts after the platform sent more than one. */
export async function POST(request: NextRequest) {
  try {
    const session = await requirePortalTab('channels', 'act');
    await portalTabsService.requireConnectNew(session.organizationId, session.customerId);
    const { internalIds, provider } = bodySchema.parse(await request.json());
    await integrationService.savePortalPages(session, internalIds, provider);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
