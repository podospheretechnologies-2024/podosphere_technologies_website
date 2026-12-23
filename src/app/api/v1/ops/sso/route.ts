import type { NextRequest } from 'next/server';
import { readJson, withOpsKey } from '@/modules/social/server/ops-portal/ops-portal.api';
import { ssoSchema } from '@/modules/social/server/ops-portal/ops-portal.schema';
import { ssoService } from '@/modules/social/server/ops-portal/sso.service';

export async function POST(request: NextRequest) {
  return withOpsKey('sso:issue', request, async (ctx) => {
    const body = ssoSchema.parse(await readJson(request));
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    return Response.json(await ssoService.issue(ctx, body, ip), {
      headers: { 'Cache-Control': 'no-store' },
    });
  });
}
