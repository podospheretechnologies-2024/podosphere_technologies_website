import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { competitorService } from '@/modules/social/server/analytics/competitor.service';
import { growthClientFromScope } from '@/modules/social/server/growth/growth-scope';
import { prisma } from '@/shared/lib/prisma';
import { requireRole } from '@/shared/server/access';
import { getClientScope, scopeWhere } from '@/shared/server/client-scope';
import { errorResponse, HttpError } from '@/shared/server/http-error';

const competitorSchema = z.object({
  name: z.string().trim().min(1).max(191),
  externalId: z.string().trim().min(1).max(191),
  platform: z.enum(['instagram', 'facebook']),
});

const assignSchema = z.object({ id: z.string().min(1), customerId: z.string().min(1) });

/** A competitor belongs to the chosen client, so one has to be chosen. */
export async function POST(request: NextRequest) {
  try {
    const { organizationId, customerId } = await growthClientFromScope(
      await getClientScope('draft')
    );
    const input = competitorSchema.parse(await request.json());

    return Response.json(await competitorService.add(organizationId, customerId, input));
  } catch (error) {
    return errorResponse(error);
  }
}

/** An owner or admin gives an older competitor without a client its client. */
export async function PATCH(request: NextRequest) {
  try {
    const { organization } = await requireRole('ADMIN');
    const { id, customerId } = assignSchema.parse(await request.json());
    await competitorService.assignClient(organization.id, id, customerId);
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const scope = await getClientScope('draft');
    const id = request.nextUrl.searchParams.get('id');
    if (!id) throw new HttpError(400, 'Missing ID');

    const deleted = await prisma.socialCompetitor.deleteMany({
      where: { ...scopeWhere(scope), id },
    });
    if (deleted.count === 0) throw new HttpError(404, 'Not found');
    return Response.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
