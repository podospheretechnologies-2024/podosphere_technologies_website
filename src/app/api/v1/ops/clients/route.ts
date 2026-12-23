import type { NextRequest } from 'next/server';
import { readJson, withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { linkClientSchema } from '@/modules/social/server/ops-portal/ops-portal.schema';
import { portalClientsService } from '@/modules/social/server/ops-portal/portal-clients.service';

export async function GET(request: NextRequest) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) =>
    Response.json({ clients: await portalClientsService.list(organizationId) })
  );
}

export async function POST(request: NextRequest) {
  return withOpsKey('ops:sync', request, async ({ organizationId }) => {
    const body = linkClientSchema.parse(await readJson(request));
    const { created, client } = await portalClientsService.linkOrCreate(organizationId, body);
    return Response.json({ client }, { status: created ? 201 : 200 });
  });
}
