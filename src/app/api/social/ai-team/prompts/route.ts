import type { NextRequest } from 'next/server';
import { teamPrompts } from '@/modules/social/server/ai-team/team.prompts';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** The instructions each role works with. */
export async function GET(request: NextRequest) {
  try {
    await getClientScope('view', request.nextUrl.searchParams.get('client') ?? undefined);
    return Response.json(teamPrompts());
  } catch (error) {
    return errorResponse(error);
  }
}
