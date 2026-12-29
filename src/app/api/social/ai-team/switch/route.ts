import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { teamSwitchService } from '@/modules/social/server/ai-team/team-switch.service';
import { requireRole } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const bodySchema = z.object({ enabled: z.boolean() });

const scopeOf = (request: NextRequest) =>
  getClientScope('view', request.nextUrl.searchParams.get('client') ?? undefined);

/** Whether the AI team works for this client. */
export async function GET(request: NextRequest) {
  try {
    return Response.json(await teamSwitchService.get(await scopeOf(request)));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Owner / admin only. */
export async function PUT(request: NextRequest) {
  try {
    await requireRole('ADMIN');
    const { enabled } = bodySchema.parse(await request.json());
    return Response.json(await teamSwitchService.set(await scopeOf(request), enabled));
  } catch (error) {
    return errorResponse(error);
  }
}
