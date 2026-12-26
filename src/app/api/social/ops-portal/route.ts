import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { connectPortalSchema } from '@/modules/social/server/ops-portal/ops-portal.schema';
import { portalLinkService } from '@/modules/social/server/ops-portal/portal-link.service';
import { requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

export async function GET() {
  try {
    const ctx = await requireRole('ADMIN');
    return Response.json(await portalLinkService.status(ctx.organization.id));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Connect (or reconnect): the key and secret in the answer are shown once. */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole('ADMIN');
    const { baseUrl } = connectPortalSchema.parse(await request.json());
    const result = await portalLinkService.connect({
      organizationId: ctx.organization.id,
      actorUserId: ctx.user.id,
      actorRole: ctx.role,
      impersonatorId: ctx.impersonatedBy,
      baseUrl,
    });
    return Response.json(result, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}

const settingsSchema = z.strictObject({ paymentRemindersFromPortal: z.boolean() });

export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requireRole('ADMIN');
    const body = settingsSchema.parse(await request.json());
    return Response.json(
      await portalLinkService.setPaymentReminders({
        organizationId: ctx.organization.id,
        enabled: body.paymentRemindersFromPortal,
        actorUserId: ctx.user.id,
        impersonatorId: ctx.impersonatedBy,
      })
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE() {
  try {
    const ctx = await requireRole('ADMIN');
    await portalLinkService.disconnect(ctx.organization.id, ctx.user.id, ctx.impersonatedBy);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
