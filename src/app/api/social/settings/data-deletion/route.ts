import { deletionRequestService } from '@/modules/social/server/integrations/deletion-request.service';
import { requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** Open data deletion requests from this workspace's own people. OWNER/ADMIN only. */
export async function GET() {
  try {
    const ctx = await requireRole('ADMIN');
    return Response.json(await deletionRequestService.listOpen(ctx.organization.id));
  } catch (error) {
    return errorResponse(error);
  }
}
