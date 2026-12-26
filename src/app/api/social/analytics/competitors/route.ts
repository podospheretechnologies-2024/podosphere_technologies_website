import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { growthClientFromScope } from '@/modules/social/server/growth/growth-scope';
import { prisma } from '@/shared/lib/prisma';
import { getClientScope, scopeWhere } from '@/shared/server/client-scope';
import { errorResponse, HttpError } from '@/shared/server/http-error';

const competitorSchema = z.object({
  name: z.string().trim().min(1).max(191),
  externalId: z.string().trim().min(1).max(191),
  platform: z.enum(['instagram', 'facebook']),
});

/** A competitor belongs to the chosen client, so one has to be chosen. */
export async function POST(request: NextRequest) {
  try {
    const { organizationId, customerId } = await growthClientFromScope(await getClientScope('view'));
    const input = competitorSchema.parse(await request.json());

    const existing = await prisma.socialCompetitor.findFirst({
      where: { organizationId, customerId, platform: input.platform, externalId: input.externalId },
      select: { id: true },
    });
    if (existing) throw new HttpError(409, 'This competitor is already tracked for this client.');

    const competitor = await prisma.socialCompetitor.create({
      data: { organizationId, customerId, ...input },
    });
    return Response.json(competitor);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const scope = await getClientScope('view');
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
