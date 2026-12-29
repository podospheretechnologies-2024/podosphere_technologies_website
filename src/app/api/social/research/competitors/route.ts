import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { loadTeamClient } from '@/modules/social/server/ai-team/team.service';
import { compareListService } from '@/modules/social/server/research/compare-list.service';
import { loadCompare } from '@/modules/social/server/research/compare.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const addSchema = z.object({
  value: z.string().trim().min(1, 'Enter an Instagram name or a website').max(500, 'Too long'),
});

/** Our Instagram accounts beside those of the competitors, from what is saved. */
export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'view',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    return Response.json(await loadCompare(await loadTeamClient(scope)));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Adds an Instagram account, which is read right away, or a website. */
export async function POST(request: NextRequest) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { value } = addSchema.parse(await request.json());
    return Response.json(await compareListService.add(scope, value), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
