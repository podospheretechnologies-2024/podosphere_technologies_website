import type { NextRequest } from 'next/server';
import { usePostSchema } from '@/modules/social/server/ai-team/team.schema';
import { teamService } from '@/modules/social/server/ai-team/team.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ group: string }> };

/** Puts it in the draft on the calendar. Nothing is sent or scheduled. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const body = usePostSchema.parse(await request.json());
    return Response.json(await teamService.use(scope, (await params).group, body, user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
