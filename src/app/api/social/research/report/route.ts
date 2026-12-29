import type { NextRequest } from 'next/server';
import {
  reportIdeasSchema,
  reportStartSchema,
} from '@/modules/social/server/research/report.schema';
import { reportService } from '@/modules/social/server/research/report.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const clientOf = (request: NextRequest) => request.nextUrl.searchParams.get('client') ?? undefined;

export async function GET(request: NextRequest) {
  try {
    return Response.json(
      await reportService.overview(await getClientScope('view', clientOf(request)))
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Starts the report. Costs AI credit, so only a press of the button comes here. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope('draft', clientOf(request));
    const { user } = await getAccess();
    await reportService.start(scope, reportStartSchema.parse(await request.json()), user.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Which ideas go to the planner and the maker. */
export async function PATCH(request: NextRequest) {
  try {
    const scope = await getClientScope('draft', clientOf(request));
    const { kept } = reportIdeasSchema.parse(await request.json());
    await reportService.keepIdeas(scope, kept);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
