import type { NextRequest } from 'next/server';
import { guideQuestionSchema, guideService } from '@/modules/social/server/guide/guide.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const scopeOf = (request: NextRequest) =>
  getClientScope('view', request.nextUrl.searchParams.get('client') ?? undefined);

/** Can a free question be asked for this client, and what does it cost. */
export async function GET(request: NextRequest) {
  try {
    return Response.json(await guideService.status(await scopeOf(request)));
  } catch (error) {
    return errorResponse(error);
  }
}

/** One free question. It changes nothing. */
export async function POST(request: NextRequest) {
  try {
    const scope = await scopeOf(request);
    const body = guideQuestionSchema.parse(await request.json());
    return Response.json(await guideService.ask(scope, body));
  } catch (error) {
    return errorResponse(error);
  }
}
