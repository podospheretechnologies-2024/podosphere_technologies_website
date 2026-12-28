import type { NextRequest } from 'next/server';
import { bellClients } from '@/modules/social/server/notifications/bell-clients';
import { notificationService } from '@/modules/social/server/notifications/notification.service';
import { getAccess } from '@/shared/server/access';
import { errorResponse } from '@/shared/server/http-error';

export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    const unreadOnly = request.nextUrl.searchParams.get('unread') === '1';
    const limitParam = request.nextUrl.searchParams.get('limit');
    const limit = limitParam ? Number.parseInt(limitParam, 10) : undefined;

    return Response.json(
      await notificationService.list(access.organization.id, bellClients(access), access.user, {
        unreadOnly,
        limit: Number.isFinite(limit) ? limit : undefined,
      })
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** Mark all unread notifications as read, for the signed-in user only. */
export async function PATCH() {
  try {
    const access = await getAccess();
    return Response.json(
      await notificationService.markAllRead(
        access.organization.id,
        bellClients(access),
        access.user
      )
    );
  } catch (error) {
    return errorResponse(error);
  }
}
