import type { NextRequest } from 'next/server';
import { loadTeamClient } from '@/modules/social/server/ai-team/team.service';
import { editSourceSchema, sourceService } from '@/modules/social/server/research/source.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

/** One source with all of its text. */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'view',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    return Response.json(
      await sourceService.detail(await loadTeamClient(scope), (await params).id)
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Another title, or other words of a note. */
export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const client = await loadTeamClient(scope);
    const body = editSourceSchema.parse(await request.json());
    await sourceService.edit(client, (await params).id, body);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    await sourceService.remove(await loadTeamClient(scope), (await params).id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
