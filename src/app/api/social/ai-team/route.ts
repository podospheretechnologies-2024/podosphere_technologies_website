import type { NextRequest } from 'next/server';
import { monthSchema } from '@/modules/social/server/ai-team/team.schema';
import { teamService } from '@/modules/social/server/ai-team/team.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope, singleAssignedCustomerId } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** The AI team of one client: who does what in `?month=`, and what waits for a person. */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const scope = await getClientScope('view', searchParams.get('client') ?? undefined);
    const access = await getAccess();
    const month = searchParams.get('month');
    const customerId = singleAssignedCustomerId(scope);
    return Response.json(
      await teamService.overview(
        scope,
        month ? monthSchema.parse(month) : null,
        customerId !== null && access.can('inbox', customerId)
      )
    );
  } catch (error) {
    return errorResponse(error);
  }
}
