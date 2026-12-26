import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { approvalReminderService } from '@/modules/social/server/portal/approval-reminder.service';
import { requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

type Context = RouteContext<'/api/social/clients/[id]/approval-reminders'>;

const bodySchema = z.object({ enabled: z.boolean() });

/** Owner / admin only: the approval reminders of one client. Reading them sends nothing. */
export async function GET(_request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { organization } = await requireRole('ADMIN');
    return Response.json(await approvalReminderService.get(organization.id, id));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest, ctx: Context) {
  try {
    const { id } = await ctx.params;
    const { organization } = await requireRole('ADMIN');
    const { enabled } = bodySchema.parse(await request.json());
    return Response.json(await approvalReminderService.set(organization.id, id, enabled));
  } catch (error) {
    return errorResponse(error);
  }
}
