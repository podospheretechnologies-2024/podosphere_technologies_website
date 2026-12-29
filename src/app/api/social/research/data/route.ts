import type { NextRequest } from 'next/server';
import { loadTeamClient } from '@/modules/social/server/ai-team/team.service';
import { addSourceSchema, sourceService } from '@/modules/social/server/research/source.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** What the team gave about the client, and what the app knows by itself. */
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'view',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    return Response.json(await sourceService.overview(await loadTeamClient(scope)));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Adds a note or a link. The page of a link is read right away, without AI. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const client = await loadTeamClient(scope);
    await sourceService.add(client, addSourceSchema.parse(await request.json()), user.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
