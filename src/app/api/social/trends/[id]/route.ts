import type { NextRequest } from 'next/server';
import { markTrendSchema, trendService } from '@/modules/social/server/trends/trend.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Params = { params: Promise<{ id: string }> };

/** Hides an item for this client, or shows it again. */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { id } = await params;
    const { dismissed } = markTrendSchema.parse(await request.json());
    await trendService.setDismissed(scope, id, dismissed);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
