import type { NextRequest } from 'next/server';
import { writingRulesService } from '@/modules/social/server/ai/writing-rules.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** The rules of `?client=`, else of the selected client. Same permission as saving the brand kit. */
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    return Response.json(await writingRulesService.list(scope));
  } catch (error) {
    return errorResponse(error);
  }
}
