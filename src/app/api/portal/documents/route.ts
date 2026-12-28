import { portalDocumentService } from '@/modules/social/server/documents/portal-document.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

/** Documents that were sent to this client. Client and organization come from the session. */
export async function GET() {
  try {
    const session = await requirePortalTab('content', 'view');
    return Response.json({ documents: await portalDocumentService.list(session) });
  } catch (error) {
    return errorResponse(error);
  }
}
