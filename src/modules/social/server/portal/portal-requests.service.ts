import 'server-only';
import { dayLabel } from '@/shared/lib/day-label';
import { resolveTimeZone, todayIn } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import type { PortalSession } from '../approvals/approval.service';
import { assertClientSession } from '../approvals/client-session';
import { notificationService } from '../notifications/notification.service';
import { portalEvents } from '../ops-portal/portal-events.service';
import type {
  CreatePortalPostRequestBody,
  CreatePortalRequestBody,
  UpdatePortalRequestBody,
} from './portal-requests.schema';

export type PortalRequestRow = {
  id: string;
  type: string;
  title: string;
  detail: string | null;
  status: string;
  reply: string | null;
  createdAt: string;
  updatedAt: string;
};

const ONLY_THEIR_REQUEST = 'Only they can send a request.';

function mapRow(row: {
  id: string;
  type: string;
  title: string;
  detail: string | null;
  status: string;
  reply: string | null;
  createdAt: Date;
  updatedAt: Date;
}): PortalRequestRow {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    detail: row.detail,
    status: row.status,
    reply: row.reply,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Tell the agency in the app. The client's request is saved already, so this never throws. */
async function notifyAgency(session: PortalSession, title: string): Promise<void> {
  const { organizationId, customerId } = session;
  try {
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId },
      select: { name: true },
    });
    await notificationService.clientRequested(organizationId, {
      customerId,
      customerName: customer?.name ?? 'A client',
      title,
    });
  } catch (error) {
    console.error('[portal-requests] could not notify the agency', error);
  }
}

export const portalRequestsService = {
  async listForPortal(session: PortalSession): Promise<PortalRequestRow[]> {
    const rows = await prisma.socialPortalRequest.findMany({
      where: {
        organizationId: session.organizationId,
        customerId: session.customerId,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        type: true,
        title: true,
        detail: true,
        status: true,
        reply: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return rows.map(mapRow);
  },

  async createForPortal(
    session: PortalSession,
    body: CreatePortalRequestBody
  ): Promise<PortalRequestRow> {
    assertClientSession(session, ONLY_THEIR_REQUEST);
    const row = await prisma.socialPortalRequest.create({
      data: {
        organizationId: session.organizationId,
        customerId: session.customerId,
        approverId: session.approverId,
        type: body.type,
        title: body.title,
        detail: body.detail?.trim() ? body.detail.trim() : null,
        status: 'open',
      },
      select: {
        id: true,
        type: true,
        title: true,
        detail: true,
        status: true,
        reply: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    void portalEvents.portalRequestCreated(session.organizationId, row.id);
    await notifyAgency(session, row.title);
    return mapRow(row);
  },

  /**
   * Calendar "request a post": fixed type `post`, org/customer/approver from session only.
   * Due date is folded into detail so the agency sees it on the existing Requests list.
   */
  async createPostRequestForPortal(
    session: PortalSession,
    body: CreatePortalPostRequestBody
  ): Promise<PortalRequestRow> {
    assertClientSession(session, ONLY_THEIR_REQUEST);
    const parts: string[] = [];
    if (body.dueDate) {
      const organization = await prisma.organization.findUnique({
        where: { id: session.organizationId },
        select: { timeZone: true },
      });
      if (body.dueDate < todayIn(resolveTimeZone(organization?.timeZone))) {
        throw new HttpError(400, 'That day has passed. Pick today or a later day.');
      }
      parts.push(`Needed by: ${dayLabel(body.dueDate)}`);
    }
    if (body.brief?.trim()) parts.push(body.brief.trim());
    const detail = parts.length > 0 ? parts.join('\n\n') : null;

    const row = await prisma.socialPortalRequest.create({
      data: {
        organizationId: session.organizationId,
        customerId: session.customerId,
        approverId: session.approverId,
        type: 'post',
        title: body.title.trim(),
        detail,
        status: 'open',
      },
      select: {
        id: true,
        type: true,
        title: true,
        detail: true,
        status: true,
        reply: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    void portalEvents.portalRequestCreated(session.organizationId, row.id);
    await notifyAgency(session, row.title);

    await logAudit({
      action: 'portal.request_post',
      targetType: 'portal_request',
      targetId: row.id,
      metadata: {
        customerId: session.customerId,
        approverId: session.approverId,
        ...(body.dueDate ? { dueDate: body.dueDate } : {}),
      },
    });

    return mapRow(row);
  },

  async listForAgency(organizationId: string, customerId: string): Promise<PortalRequestRow[]> {
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!customer) throw new HttpError(404, 'Client not found');

    const rows = await prisma.socialPortalRequest.findMany({
      where: { organizationId, customerId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        type: true,
        title: true,
        detail: true,
        status: true,
        reply: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return rows.map(mapRow);
  },

  async updateForAgency(
    organizationId: string,
    customerId: string,
    requestId: string,
    body: UpdatePortalRequestBody
  ): Promise<PortalRequestRow> {
    const existing = await prisma.socialPortalRequest.findFirst({
      where: { id: requestId, organizationId, customerId },
      select: { id: true },
    });
    if (!existing) throw new HttpError(404, 'Request not found');

    const row = await prisma.socialPortalRequest.update({
      where: { id: requestId },
      data: {
        ...(body.status ? { status: body.status } : {}),
        ...(body.reply !== undefined ? { reply: body.reply } : {}),
      },
      select: {
        id: true,
        type: true,
        title: true,
        detail: true,
        status: true,
        reply: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return mapRow(row);
  },
};
