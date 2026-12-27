import { getAccess } from '@/shared/server/access';
import { canViewAds, getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';
import { clientsSummary } from '@/modules/social/server/growth/growth.service';

export async function GET() {
  try {
    const [access, scope] = [await getAccess(), await getClientScope('view')];
    return Response.json(await clientsSummary(scope, { includeAds: canViewAds(access, scope) }));
  } catch (error) {
    return errorResponse(error);
  }
}
