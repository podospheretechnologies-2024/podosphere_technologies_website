import type { NextRequest } from 'next/server';
import {
  decideDeletionRequestSchema,
  deletionRequestService,
} from '@/modules/social/server/integrations/deletion-request.service';
import { requireRole } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

/** Confirm (deletes the listed channels) or decline a request. OWNER/ADMIN only. */
export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole('ADMIN');
    const { id } = await props.params;
    const body = decideDeletionRequestSchema.parse(await request.json());
    if (body.action === 'confirm') {
      await deletionRequestService.confirm(ctx.organization.id, id, body.channelIds);
    } else {
      await deletionRequestService.decline(ctx.organization.id, id);
    }
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
