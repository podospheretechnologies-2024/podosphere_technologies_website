import type { NextRequest } from 'next/server';
import {
  writingRuleChangeSchema,
  writingRulesService,
} from '@/modules/social/server/ai/writing-rules.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Params = { params: Promise<{ id: string }> };

/** Use, edit or dismiss one rule. Same permission as saving the brand kit. */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { user } = await getAccess();
    const { id } = await params;
    const change = writingRuleChangeSchema.parse(await request.json());
    await writingRulesService.change(scope, id, change, user.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
