import type { NextRequest } from 'next/server';
import { errorResponse } from '@/shared/server/http-error';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { resolveRange } from '@/modules/social/server/growth/growth.service';
import { growthRequest } from '@/modules/social/server/growth/growth-http';
import { shopifyService } from '@/modules/social/server/growth/shopify.service';
import { ga4Service } from '@/modules/social/server/growth/ga4.service';
import { prisma } from '@/shared/lib/prisma';

/** `preset`, `from` and `to` choose the dates of the daily visits; the tables are the last 30 days. */
export async function GET(request: NextRequest) {
  try {
    const { gc } = await growthRequest('view');
    const { organizationId, customerId } = gc;
    const query = request.nextUrl.searchParams;
    const { from, to } = await resolveRange(
      organizationId,
      customerId,
      query.get('preset'),
      query.get('from'),
      query.get('to'),
      await orgTimeZone(organizationId)
    );
    const [store, ga4, ga4Days, snapshot] = await Promise.all([
      shopifyService.get(organizationId, customerId),
      ga4Service.website(organizationId, customerId),
      ga4Service.websiteDays(organizationId, customerId, { from, to }),
      prisma.shopifyTrafficSnapshot.findFirst({
        where: { organizationId, customerId },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const otherSite = await ga4Service.otherSite(
      organizationId,
      customerId,
      ga4.snapshot?.streams,
      store.connected ? store.primaryUrl : null
    );
    return Response.json({
      store,
      ga4,
      ga4Days,
      otherSite,
      snapshot: snapshot
        ? {
            periodStart: snapshot.periodStart.toISOString().slice(0, 10),
            periodEnd: snapshot.periodEnd.toISOString().slice(0, 10),
            sessions: snapshot.sessions,
            addToCart: snapshot.addToCart,
            orders: snapshot.orders,
            landing: snapshot.landing,
            sources: snapshot.sources,
            devices: snapshot.devices,
            note: snapshot.note,
          }
        : null,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
