import type { NextRequest } from 'next/server';
import { withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { threadQuerySchema } from '@/modules/social/server/ops-portal/ops-portal.schema';
import { portalChatService } from '@/modules/social/server/ops-portal/portal-chat.service';

type Params = { params: Promise<{ customerId: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) => {
    const { customerId } = await params;
    const page = threadQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return Response.json(await portalChatService.thread(organizationId, customerId, page));
  });
}
