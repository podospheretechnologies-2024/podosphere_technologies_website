import type { NextRequest } from 'next/server';
import {
  campaignThemeService,
  suggestThemesSchema,
} from '@/modules/social/server/ai/campaign-theme.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

/** Themes of `?client=`, else of the selected client. Same permission as making draft posts. */
function draftScope(request: NextRequest) {
  return getClientScope('draft', request.nextUrl.searchParams.get('client') ?? undefined);
}

export async function GET(request: NextRequest) {
  try {
    return Response.json(await campaignThemeService.list(await draftScope(request)));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Asks the AI for themes for one month. */
export async function POST(request: NextRequest) {
  try {
    const scope = await draftScope(request);
    const { user } = await getAccess();
    const body = suggestThemesSchema.parse(await request.json());
    await campaignThemeService.suggest(scope, body, user.id);
    return Response.json(await campaignThemeService.list(scope));
  } catch (error) {
    return errorResponse(error);
  }
}
