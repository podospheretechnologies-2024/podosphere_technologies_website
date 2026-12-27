import { NextResponse } from 'next/server';
import { overviewService } from '@/modules/social/server/overview/overview.service';
import { getAccess } from '@/shared/server/access';
import { canViewAds, getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

export async function GET() {
  try {
    const [access, scope] = [await getAccess(), await getClientScope('view')];
    const overview = await overviewService.summarize(scope, {
      includeAds: canViewAds(access, scope),
    });
    return NextResponse.json(overview);
  } catch (error) {
    return errorResponse(error);
  }
}
