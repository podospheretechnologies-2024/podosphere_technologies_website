import type { NextRequest } from 'next/server';
import { planService } from '@/modules/social/server/billing/plan.service';
import {
  inboxReport,
  inboxReportDaysSchema,
} from '@/modules/social/server/inbox/inbox-report.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** How fast people got an answer: `?days=7` or `?days=30`. */
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope('inbox');
    await planService.assertFeature(scope.organizationId, 'inbox');
    const days = inboxReportDaysSchema.parse(request.nextUrl.searchParams.get('days') ?? '7');
    return Response.json(await inboxReport(scope, days));
  } catch (error) {
    return errorResponse(error);
  }
}
