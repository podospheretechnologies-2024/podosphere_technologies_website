import type { NextRequest } from 'next/server';
import {
  calendarEditSchema,
  calendarStartSchema,
} from '@/modules/social/server/research/calendar.schema';
import { calendarService } from '@/modules/social/server/research/calendar.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const clientOf = (request: NextRequest) => request.nextUrl.searchParams.get('client') ?? undefined;

export async function GET(request: NextRequest) {
  try {
    return Response.json(
      await calendarService.overview(await getClientScope('view', clientOf(request)))
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Starts the plan. Costs AI credit, so only a press of the button comes here. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope('draft', clientOf(request));
    const { user } = await getAccess();
    await calendarService.start(scope, calendarStartSchema.parse(await request.json()), user.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Changes one post of the plan. */
export async function PATCH(request: NextRequest) {
  try {
    const scope = await getClientScope('draft', clientOf(request));
    await calendarService.edit(scope, calendarEditSchema.parse(await request.json()));
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
