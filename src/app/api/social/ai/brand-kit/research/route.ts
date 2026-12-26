import type { NextRequest } from 'next/server';
import { brandResearchSchema } from '@/modules/social/server/ai/brand-research.schema';
import { brandResearchService } from '@/modules/social/server/ai/brand-research.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';
import { keepAliveJson } from '@/shared/server/keep-alive-json';

/** What the research box starts with: the client and its website, when one is saved. */
export async function GET() {
  try {
    const scope = await getClientScope('draft');
    return Response.json(await brandResearchService.start(scope));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Suggests brand kit values. Saves nothing; `PUT /api/social/ai/brand-kit` does. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope('draft');
    const body = brandResearchSchema.parse(await request.json());
    return await keepAliveJson(brandResearchService.research(scope, body));
  } catch (error) {
    return errorResponse(error);
  }
}
