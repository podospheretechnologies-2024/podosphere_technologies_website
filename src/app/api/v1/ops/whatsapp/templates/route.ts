import type { NextRequest } from 'next/server';
import { withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { portalChatService } from '@/modules/social/server/ops-portal/portal-chat.service';

/** The agency number's approved templates, saved for an hour. `?fresh=1` asks Meta again. */
export async function GET(request: NextRequest) {
  const fresh = request.nextUrl.searchParams.get('fresh') === '1';
  return withOpsKey('ops:sync', request, async ({ organizationId }) =>
    Response.json({ templates: await portalChatService.templates(organizationId, { fresh }) })
  );
}
