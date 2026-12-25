import { opsLinkService } from '@/modules/ops-link/server/ops-link.service';
import { errorResponse, HttpError } from '@/shared/server/http-error';

type Params = { params: Promise<{ portalClientId: string }> };

/** Operations Portal → Podo Social (signed). Posts, approvals and leads for one linked client. */
export async function GET(request: Request, { params }: Params) {
  try {
    const organizationId = await opsLinkService.verifyServerCall(request, '');
    const { portalClientId } = await params;
    if (!portalClientId || portalClientId.length > 64) throw new HttpError(400, 'Invalid portal client id');
    return Response.json(await opsLinkService.clientSummary(organizationId, portalClientId));
  } catch (error) {
    return errorResponse(error);
  }
}
