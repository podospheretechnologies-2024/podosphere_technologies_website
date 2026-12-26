import type { NextRequest } from 'next/server';
import { requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';
import { logAudit } from '@/shared/server/audit.service';
import { updateClientLinksSchema } from '@/modules/social/server/customers/customer.schema';
import { customerService } from '@/modules/social/server/customers/customer.service';

/** Admin: replace the channels and ad accounts linked to this client, or change its switches. */
export async function PATCH(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await props.params;
    const ctx = await requireRole('ADMIN');
    const body = updateClientLinksSchema.parse(await request.json());
    const customer = await customerService.updateClientLinks(ctx.organization.id, id, body);

    await logAudit({
      action: 'update_client_links',
      targetType: 'SocialCustomer',
      targetId: customer.id,
      metadata: {
        channels: body.integrationIds?.length ?? 0,
        metaAds: body.adAccountIds?.length ?? 0,
        googleAds: body.googleAdAccountIds?.length ?? 0,
        confirmedMove: body.force,
        weeklyPlanEnabled: body.weeklyPlanEnabled,
        autoSendToClient: body.autoSendToClient,
        autoPlanImages: body.autoPlanImages,
      },
    });

    return Response.json(customer);
  } catch (error) {
    return errorResponse(error);
  }
}

/** Admin only: soft-delete a client row (unlink assets, kill portal access). */
export async function DELETE(_request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await props.params;
    const ctx = await requireRole('ADMIN');
    const result = await customerService.softDeleteClient(ctx.organization.id, id);

    await logAudit({
      action: 'delete_client',
      targetType: 'SocialCustomer',
      targetId: result.id,
      metadata: { name: result.name },
    });

    return Response.json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
