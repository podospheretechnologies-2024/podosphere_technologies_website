import { portalLinkService } from '@/modules/social/server/ops-portal/portal-link.service';
import { requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

export async function POST() {
  try {
    const ctx = await requireRole('ADMIN');
    const result = await portalLinkService.rotate({
      organizationId: ctx.organization.id,
      actorUserId: ctx.user.id,
      actorRole: ctx.role,
      impersonatorId: ctx.impersonatedBy,
    });
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}
