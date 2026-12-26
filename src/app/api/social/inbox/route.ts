import type { NextRequest } from 'next/server';
import { listThreadsQuerySchema } from '@/modules/social/server/inbox/inbox.schema';
import { inboxService } from '@/modules/social/server/inbox/inbox.service';
import { planService } from '@/modules/social/server/billing/plan.service';
import { getAccess } from '@/shared/server/access';
import { getClientScope } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

export async function GET(request: NextRequest) {
  try {
    const scope = await getClientScope('inbox');
    await planService.assertFeature(scope.organizationId, 'inbox');
    const params = request.nextUrl.searchParams;
    const text = (name: string) => params.get(name) || undefined;
    const { q, ...filters } = listThreadsQuerySchema.parse({
      view: text('view'),
      platform: text('platform'),
      kind: text('kind'),
      label: text('label'),
      q: text('q'),
    });
    const assigneeParam = params.get('assigneeId');
    const before = text('before') ? new Date(text('before')!) : undefined;
    return Response.json(
      await inboxService.listThreads(scope, {
        ...filters,
        search: q,
        aiLabel: text('aiLabel'),
        aiPriority: text('aiPriority'),
        limit: Number(params.get('limit')) || undefined,
        ...(before && !Number.isNaN(before.getTime()) ? { before } : {}),
        ...(filters.view === 'mine' ? { userId: (await getAccess()).user.id } : {}),
        ...(assigneeParam === null
          ? {}
          : {
              assigneeId:
                assigneeParam === '' || assigneeParam === 'unassigned' ? null : assigneeParam,
            }),
      })
    );
  } catch (error) {
    return errorResponse(error);
  }
}
