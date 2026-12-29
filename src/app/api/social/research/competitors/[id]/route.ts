import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { compareListService } from '@/modules/social/server/research/compare-list.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Context = { params: Promise<{ id: string }> };

const kindSchema = z.enum(['account', 'site'], 'Say what to remove');

/** Takes an account or a website off the list, on the other pages too. */
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const query = request.nextUrl.searchParams;
    const scope = await getClientScope('draft', query.get('client') ?? undefined);
    await compareListService.remove(scope, kindSchema.parse(query.get('kind')), (await params).id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
