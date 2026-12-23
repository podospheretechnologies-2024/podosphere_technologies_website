import type { NextRequest } from 'next/server';
import { withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { portalChatService } from '@/modules/social/server/ops-portal/portal-chat.service';

export async function GET(request: NextRequest) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) =>
    Response.json({ templates: await portalChatService.templates(organizationId) })
  );
}
