import type { NextRequest } from 'next/server';
import { calendarDraftsSchema } from '@/modules/social/server/research/calendar.schema';
import { calendarService } from '@/modules/social/server/research/calendar.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Makes drafts in internal review from posts of the plan. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const body = calendarDraftsSchema.parse(await request.json());
    return Response.json(await calendarService.makeDrafts(scope, body), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
