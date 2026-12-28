import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { clientApprovalSettingsService } from '@/modules/social/server/customers/client-approval-settings.service';
import { DRAFT_WORK } from '@/modules/social/server/posts/post-access';
import { requireClient, requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/social/clients/[id]/client-approval'>;

const bodySchema = z.object({ enabled: z.boolean() });

/** Read-only for everyone who makes posts for this client: the calendar shows it to them. */
export async function GET(_request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { organization } = await requireClient(id, DRAFT_WORK);
    return Response.json(await clientApprovalSettingsService.get(organization.id, id));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Owner / admin only: the client approval switch of one client. */
export async function PUT(request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { organization } = await requireRole('ADMIN');
    const { enabled } = bodySchema.parse(await request.json());
    return Response.json(await clientApprovalSettingsService.set(organization.id, id, enabled));
  } catch (error) {
    return errorResponse(error);
  }
}
