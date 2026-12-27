import {
  PORTAL_GROWTH_PRESETS,
  portalGrowthService,
} from '@/modules/social/server/portal/portal-growth.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

/** Client portal Growth overview (hero + performance). Session org+customer only. */
export async function GET(request: Request) {
  try {
    const session = await requirePortalTab('sales', 'view');
    const raw = new URL(request.url).searchParams.get('preset');
    const preset = PORTAL_GROWTH_PRESETS.find((id) => id === raw) ?? '30d';
    const data = await portalGrowthService.overview(session, { preset });
    return Response.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}
