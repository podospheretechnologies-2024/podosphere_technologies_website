import type { NextRequest } from 'next/server';
import { readJson, withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { sendMessageSchema } from '@/modules/social/server/ops-portal/ops-portal.schema';
import { portalChatService } from '@/modules/social/server/ops-portal/portal-chat.service';

type Params = { params: Promise<{ customerId: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  return withOpsKey('ops:sync', request, async (ctx) => {
    const { customerId } = await params;
    const body = sendMessageSchema.parse(await readJson(request));
    return Response.json(
      { message: await portalChatService.send(ctx, customerId, body) },
      { status: 201 }
    );
  });
}
