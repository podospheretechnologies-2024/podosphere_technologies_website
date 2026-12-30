import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { checkMetaAccess } from '@/modules/social/server/analytics/meta-access';
import { prisma } from '@/shared/lib/prisma';
import { requireRole } from '@/shared/server/access';
import { errorResponse, HttpError } from '@/shared/server/http-error';

const schema = z.object({ integrationId: z.string().min(1).max(64) });

/** Owners and admins: asks Meta again which permissions one of their channels has. */
export async function POST(request: NextRequest) {
  try {
    const { organization } = await requireRole('ADMIN');
    const { integrationId } = schema.parse(await request.json());
    const integration = await prisma.socialIntegration.findFirst({
      where: {
        id: integrationId,
        organizationId: organization.id,
        providerIdentifier: { in: ['facebook', 'instagram'] },
        deletedAt: null,
      },
      select: {
        id: true,
        organizationId: true,
        providerIdentifier: true,
        internalId: true,
        accessToken: true,
        refreshNeeded: true,
        additionalSettings: true,
      },
    });
    if (!integration) throw new HttpError(404, 'Channel not found');
    return Response.json(await checkMetaAccess(integration, { force: true }));
  } catch (error) {
    return errorResponse(error);
  }
}
