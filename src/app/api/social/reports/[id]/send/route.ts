import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { reportService } from '@/modules/social/server/reports/report.service';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const reportIdSchema = z.string().min(1).max(64);

type Context = { params: Promise<{ id: string }> };

/** ADMIN: who this report would go to, for the confirm step. Sends nothing. */
export async function GET(_request: NextRequest, ctx: Context) {
  try {
    await requireRole('ADMIN');
    const scope = await getClientScope('reports');
    const reportId = reportIdSchema.parse((await ctx.params).id);
    return Response.json(await reportService.recipients(scope, reportId));
  } catch (error) {
    return errorResponse(error);
  }
}

/** ADMIN: send one finished report to its client. Works once per report. */
export async function POST(_request: NextRequest, ctx: Context) {
  try {
    const { user } = await requireRole('ADMIN');
    const scope = await getClientScope('reports');
    const reportId = reportIdSchema.parse((await ctx.params).id);
    return Response.json(await reportService.send(scope, reportId, user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
