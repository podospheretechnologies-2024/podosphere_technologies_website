import type { NextRequest } from 'next/server';
import { competitorSchema } from '@/modules/social/server/ai-team/team.schema';
import { teamService } from '@/modules/social/server/ai-team/team.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Adds the website of a competitor. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const body = competitorSchema.parse(await request.json());
    await teamService.addCompetitor(scope, body);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
