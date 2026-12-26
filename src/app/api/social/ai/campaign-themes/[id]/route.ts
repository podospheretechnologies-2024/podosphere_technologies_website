import type { NextRequest } from 'next/server';
import {
  campaignThemeChangeSchema,
  campaignThemeService,
} from '@/modules/social/server/ai/campaign-theme.service';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

type Params = { params: Promise<{ id: string }> };

/** Save a theme, draft its month, or end it. Same permission as making draft posts. */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const scope = await getClientScope(
      'draft',
      request.nextUrl.searchParams.get('client') ?? undefined
    );
    const { id } = await params;
    const change = campaignThemeChangeSchema.parse(await request.json());
    if (change.action === 'save') await campaignThemeService.save(scope, id, change);
    else if (change.action === 'draft') await campaignThemeService.startDrafts(scope, id);
    else await campaignThemeService.end(scope, id);
    return Response.json(await campaignThemeService.list(scope));
  } catch (error) {
    return errorResponse(error);
  }
}
