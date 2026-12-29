import type { NextRequest } from 'next/server';
import { editMadeSchema } from '@/modules/social/server/ai-team/team.schema';
import { teamService } from '@/modules/social/server/ai-team/team.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ group: string }> };

/** One post with what was made for it and what the reviewer found. */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'view',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    return Response.json(await teamService.detail(scope, (await params).group));
  } catch (error) {
    return errorResponse(error);
  }
}

/** A person's own changes to what was made. The post on the calendar stays as it is. */
export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const body = editMadeSchema.parse(await request.json());
    return Response.json(await teamService.edit(scope, (await params).group, body));
  } catch (error) {
    return errorResponse(error);
  }
}
