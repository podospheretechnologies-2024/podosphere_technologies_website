import type { NextRequest } from 'next/server';
import { getCurrentUser } from '@/modules/auth/server/session';
import { connectQuerySchema } from '@/modules/social/server/integrations/integration.schema';
import { integrationService } from '@/modules/social/server/integrations/integration.service';
import { startedByClient, startedByUser } from '@/modules/social/server/integrations/oauth-state';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { portalTabsService } from '@/modules/social/server/portal/portal-tabs.service';
import { requireRole } from '@/shared/server/access';
import { isUnassignedClientId, resolveSelectedClientId } from '@/shared/server/client-scope';
import { errorResponse, HttpError } from '@/shared/server/http-error';
import { getPortalSessionOrNull } from '@/shared/server/portal-session';
import { prisma } from '@/shared/lib/prisma';

// Returns the provider's OAuth URL; the browser then navigates to it.
// For agency OWNER/ADMIN, or a logged-in client whose Channels tab is set to "Can act": a client
// only reconnects channels of their own record, and adds Facebook or Instagram accounts when the
// agency switched that on for them. Members cannot start connections.
export async function GET(
  request: NextRequest,
  ctx: RouteContext<'/api/social/integrations/connect/[provider]'>
) {
  try {
    const { provider } = await ctx.params;
    const { refresh, portal } = connectQuerySchema.parse(
      Object.fromEntries(request.nextUrl.searchParams)
    );
    const user = await getCurrentUser();
    const client = portal || !user ? await getPortalSessionOrNull() : null;
    if (client && !client.agencyPreview) {
      const session = await requirePortalTab('channels', 'act');
      if (!refresh) {
        await portalTabsService.requireConnectNew(session.organizationId, session.customerId);
      }
      return Response.json(
        await integrationService.getConnectUrl(
          session.organizationId,
          provider,
          refresh,
          session.customerId,
          { fromPortal: true, startedBy: startedByClient(session) }
        )
      );
    }

    // Not `user`: with "login as owner" the channel belongs in the workspace on screen.
    const { user: viewer, organization } = await requireRole('ADMIN');
    // PS-01 / R4.1: connect under the client picked in the switcher. R5: with "All clients" or
    // "Unassigned" picked the channel is saved Unassigned (admin-only) — never block the connect.
    // Staff who look at a client's portal connect for that client, with the agency's Page picker.
    const picked = client?.customerId ?? (await resolveSelectedClientId());
    const targetClientId = picked && !isUnassignedClientId(picked) ? picked : undefined;
    if (targetClientId) {
      const row = await prisma.socialCustomer.findFirst({
        where: { id: targetClientId, organizationId: organization.id, deletedAt: null },
        select: { id: true },
      });
      if (!row) throw new HttpError(404, 'Client not found');
    }
    return Response.json(
      await integrationService.getConnectUrl(organization.id, provider, refresh, targetClientId, {
        startedBy: startedByUser(viewer.id),
      })
    );
  } catch (error) {
    return errorResponse(error);
  }
}
