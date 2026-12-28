import type { NextRequest } from 'next/server';
import {
  PORTAL_INBOX_VIEWS,
  portalInboxService,
} from '@/modules/social/server/portal/portal-inbox.service';
import { requirePortalTab } from '@/modules/social/server/portal/portal-guard';
import { errorResponse } from '@/shared/server/http-error';

/** Client portal Inbox — list threads for session org + customer only. */
export async function GET(request: NextRequest) {
  try {
    const session = await requirePortalTab('inbox', 'view');
    const asked = request.nextUrl.searchParams.get('view');
    const view = PORTAL_INBOX_VIEWS.find((name) => name === asked) ?? 'all';
    return Response.json(await portalInboxService.listThreads(session, view));
  } catch (error) {
    return errorResponse(error);
  }
}
