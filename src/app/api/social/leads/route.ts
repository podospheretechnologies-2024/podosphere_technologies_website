import type { NextRequest } from 'next/server';
import {
  assignLeadsSchema,
  leadBoardQuerySchema,
} from '@/modules/social/server/inbox/inbox.schema';
import { inboxService } from '@/modules/social/server/inbox/inbox.service';
import { leadBoardService } from '@/modules/social/server/leads/lead-board.service';
import { planService } from '@/modules/social/server/billing/plan.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope('leads');
    await planService.assertFeature(scope.organizationId, 'leads');
    const query = leadBoardQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return Response.json(await leadBoardService.get(scope, query));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const scope = await getClientScope('leads');
    await planService.assertFeature(scope.organizationId, 'leads');
    const { leadIds, assigneeId } = assignLeadsSchema.parse(await request.json());
    return Response.json(await inboxService.assignLeads(scope, leadIds, assigneeId));
  } catch (error) {
    return errorResponse(error);
  }
}
