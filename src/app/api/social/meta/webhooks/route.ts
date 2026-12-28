import type { NextRequest } from 'next/server';
import { z } from 'zod';
import {
  subscribeAppPageAndInstagramWebhooks,
  subscribeScopedAdAccounts,
  subscribeScopedMetaPages,
} from '@/modules/social/server/integrations/providers/meta/meta-webhook-subscribe';
import type { WebhookRefreshResult } from '@/modules/social/types/meta-events';
import { requireRole } from '@/shared/server/access';
import { scopeFromAccess, resolveSelectedClientId } from '@/shared/server/client-scope';
import { errorResponse } from '@/shared/server/http-error';

const bodySchema = z
  .object({
    /** When true, also call Graph `/{page-id}/subscribed_apps` for channels in scope. */
    subscribePages: z.boolean().optional().default(true),
  })
  .optional();

/**
 * Subscribe Meta Page, Instagram and ad account webhooks to POST /api/webhooks/meta.
 *
 * - Page-level: POST /{page-id}/subscribed_apps for each connected Page of the client on screen,
 *   and the same for its ad accounts. For workspace owners and admins.
 * - App-level: POST /{app-id}/subscriptions. One setting for every workspace on this server, so it
 *   only runs for a platform admin, and the address is always this server's own.
 *
 * What Meta refuses comes back as ok:false or in `refused`, never as an error.
 */
export async function POST(request: NextRequest) {
  try {
    const access = await requireRole('ADMIN');
    const scope = scopeFromAccess(access, await resolveSelectedClientId(), 'inbox');
    const json = await request.json().catch(() => ({}));
    const body = bodySchema.parse(json) ?? { subscribePages: true };

    const app = access.isPlatformAdmin ? await subscribeAppPageAndInstagramWebhooks() : [];
    const [pages, adAccounts] = body.subscribePages
      ? await Promise.all([subscribeScopedMetaPages(scope), subscribeScopedAdAccounts(scope)])
      : [[], []];

    return Response.json({
      app,
      pages,
      adAccounts,
      ok: [...app, ...pages, ...adAccounts].some((r) => r.ok),
    } satisfies WebhookRefreshResult);
  } catch (error) {
    return errorResponse(error);
  }
}
