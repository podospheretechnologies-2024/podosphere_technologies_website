import type { NextRequest } from 'next/server';
import { aiMediaRequest } from '@/modules/social/server/ai-media/ai-media-request';
import { aiConsentService } from '@/modules/social/server/ai-media/ai-consent.service';
import { consentChangeSchema } from '@/modules/social/server/ai-media/ai-media.schema';
import { errorResponse } from '@/shared/server/http-error';

/** Anyone who makes drafts can withdraw a consent at once; only an admin can approve one. */
export async function PATCH(
  request: NextRequest,
  ctx: RouteContext<'/api/social/ai/media/consents/[id]'>
) {
  try {
    const { action } = consentChangeSchema.parse(await request.json());
    const { client, access } = await aiMediaRequest(request, { adminOnly: action === 'approve' });
    await aiConsentService.change(client, access.user.id, (await ctx.params).id, action);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
