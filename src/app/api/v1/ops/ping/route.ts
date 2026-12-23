import type { NextRequest } from 'next/server';
import { withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { portalLinkService } from '@/modules/social/server/ops-portal/portal-link.service';
import { prisma } from '@/shared/lib/prisma';

export async function GET(request: NextRequest) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) => {
    const organization = await prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { id: true, name: true, slug: true, timeZone: true },
    });
    return Response.json({
      ok: true,
      organization,
      portalLinked: await portalLinkService.isLinked(organizationId),
      apiVersion: 1,
    });
  });
}
