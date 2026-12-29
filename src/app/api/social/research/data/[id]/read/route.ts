import type { NextRequest } from 'next/server';
import { loadTeamClient } from '@/modules/social/server/ai-team/team.service';
import { sourceService } from '@/modules/social/server/research/source.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** Loads the page of a link again. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    await sourceService.readAgain(await loadTeamClient(scope), (await params).id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
