import type { NextRequest } from 'next/server';
import { withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { publishPortalEvent } from '@/modules/social/server/ops-portal/portal-events.service';
import { portalLinkService } from '@/modules/social/server/ops-portal/portal-link.service';
import { HttpError } from '@/shared/server/http-error';

export async function POST(request: NextRequest) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) => {
    if (!(await portalLinkService.isLinked(organizationId))) {
      throw new HttpError(409, 'Connect the Operations portal in Podo Social settings first');
    }
    await publishPortalEvent(organizationId, 'link.test', null, {
      message: 'Hello from Podo Social',
    });
    return Response.json({ queued: true }, { status: 202 });
  });
}
