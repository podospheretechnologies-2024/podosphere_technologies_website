import type { NextRequest } from 'next/server';
import { researchCostService } from '@/modules/social/server/research/cost.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** What each press on the Research page costs about. */
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'view',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    return Response.json(await researchCostService.get(scope));
  } catch (error) {
    return errorResponse(error);
  }
}
