import 'server-only';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/shared/lib/prisma';
import { parsePortalTabsConfig } from '../../config/portal-tabs';
import { leadAnswers } from '../inbox/lead-answers';
import { toWaId } from '../whatsapp/wa-id';
import { agencyPhoneNumberId } from '../whatsapp/agency-number';
import { opsPortalQueue } from './portal-events.queue';

export type PortalEventName =
  | 'link.test'
  | 'portal_request.created'
  | 'post.failed'
  | 'post.changes_requested'
  | 'post.approved'
  | 'whatsapp.message.received'
  | 'lead.created';

async function activeLink(organizationId: string): Promise<boolean> {
  const link = await prisma.socialOpsPortalLink.findUnique({
    where: { organizationId },
    select: { status: true },
  });
  return link?.status === 'active';
}

/**
 * Build the envelope and queue it. Throws; event hooks go through `safely`.
 * Only clients linked in the portal are shared: events of any other client are not sent.
 */
export async function publishPortalEvent(
  organizationId: string,
  event: PortalEventName,
  customerId: string | null,
  data: Record<string, unknown>
): Promise<void> {
  const customer = customerId
    ? await prisma.socialCustomer.findFirst({
        where: { id: customerId, organizationId },
        select: { opsPortalClientId: true },
      })
    : null;
  if (event !== 'link.test' && !customer?.opsPortalClientId) return;
  const id = randomUUID();
  await opsPortalQueue.deliver({
    organizationId,
    eventId: id,
    body: JSON.stringify({
      id,
      event,
      sentAt: new Date().toISOString(),
      organizationId,
      customerId,
      opsPortalClientId: customer?.opsPortalClientId ?? null,
      data,
    }),
  });
}

/** A portal event must never break the action that caused it. No link configured = no-op. */
async function safely(
  organizationId: string,
  event: PortalEventName,
  run: () => Promise<void>
): Promise<void> {
  try {
    if (!(await activeLink(organizationId))) return;
    await run();
  } catch (error) {
    console.error(
      `[ops-portal] could not queue ${event}: ${error instanceof Error ? error.message : 'unknown error'}`
    );
  }
}

/** A text value of a saved payload, or null. */
function payloadText(payload: unknown, ...keys: string[]): string | null {
  const data = (payload ?? {}) as Record<string, unknown>;
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

const preview = (content: string) => content.slice(0, 200);

async function approverName(organizationId: string, approverId: string): Promise<string> {
  const approver = await prisma.clientApprover.findFirst({
    where: { id: approverId, organizationId },
    select: { name: true, email: true },
  });
  return approver?.name || approver?.email || 'Client';
}

export const portalEvents = {
  portalRequestCreated(organizationId: string, requestId: string): Promise<void> {
    return safely(organizationId, 'portal_request.created', async () => {
      const row = await prisma.socialPortalRequest.findFirst({
        where: { id: requestId, organizationId },
        include: { approver: { select: { name: true, email: true } } },
      });
      if (!row) return;
      await publishPortalEvent(organizationId, 'portal_request.created', row.customerId, {
        request: {
          id: row.id,
          type: row.type,
          title: row.title,
          detail: row.detail,
          requestedBy: row.approver.name || row.approver.email,
          createdAt: row.createdAt.toISOString(),
        },
      });
    });
  },

  postFailed(organizationId: string, postId: string, error: string): Promise<void> {
    return safely(organizationId, 'post.failed', async () => {
      const post = await prisma.socialPost.findFirst({
        where: { id: postId, organizationId },
        select: {
          id: true,
          group: true,
          content: true,
          customerId: true,
          integration: { select: { providerIdentifier: true, name: true, customerId: true } },
        },
      });
      if (!post) return;
      await publishPortalEvent(
        organizationId,
        'post.failed',
        post.customerId ?? post.integration.customerId,
        {
          post: {
            id: post.id,
            group: post.group,
            channel: { provider: post.integration.providerIdentifier, name: post.integration.name },
            contentPreview: preview(post.content),
            error,
          },
        }
      );
    });
  },

  /** A client's decision in the approval portal. */
  postDecision(input: {
    organizationId: string;
    customerId: string;
    approverId: string;
    group: string;
    approved: boolean;
    comment?: string | null;
  }): Promise<void> {
    const event = input.approved ? 'post.approved' : 'post.changes_requested';
    return safely(input.organizationId, event, async () => {
      const root = await prisma.socialPost.findFirst({
        where: {
          organizationId: input.organizationId,
          customerId: input.customerId,
          group: input.group,
          parentPostId: null,
          deletedAt: null,
        },
        select: { content: true },
      });
      const by = await approverName(input.organizationId, input.approverId);
      await publishPortalEvent(input.organizationId, event, input.customerId, {
        post: {
          group: input.group,
          contentPreview: preview(root?.content ?? ''),
          ...(input.approved ? {} : { comment: input.comment ?? '' }),
          by,
        },
      });
    });
  },

  /**
   * A lead from a Facebook / Instagram form or a WhatsApp ad was saved. Sent only for a client whose
   * "Share new leads" switch is on. `pageId` is the Page the form belongs to, when known.
   */
  leadCreated(organizationId: string, leadId: string, pageId?: string): Promise<void> {
    return safely(organizationId, 'lead.created', async () => {
      const lead = await prisma.socialLead.findFirst({
        where: { id: leadId, organizationId },
        include: { customer: { select: { portalTabs: true, deletedAt: true } } },
      });
      if (!lead?.customer || lead.customer.deletedAt) return;
      if (!parsePortalTabsConfig(lead.customer.portalTabs)?.shareLeadsWithOpsPortal) return;
      const channel = pageId
        ? await prisma.socialIntegration.findFirst({
            where: { organizationId, internalId: pageId, deletedAt: null },
            select: { name: true },
          })
        : null;
      await publishPortalEvent(organizationId, 'lead.created', lead.customerId, {
        lead: {
          id: lead.id,
          name: lead.name,
          email: lead.email,
          phone: lead.phone,
          source: lead.source,
          formName: payloadText(lead.payload, 'form_name'),
          adName: payloadText(lead.payload, 'ad_name', 'headline'),
          campaignName: payloadText(lead.payload, 'campaign_name'),
          channelName: channel?.name ?? null,
          answers: leadAnswers(lead.payload),
          createdAt: lead.createdAt.toISOString(),
        },
      });
    });
  },

  /** Only a client's own `whatsappPhone` writing to the agency number is reported. */
  whatsappReceived(input: {
    organizationId: string;
    phoneNumberId: string | null;
    waId: string;
    message: { id: string; text: string; type: string; createdAt: Date };
  }): Promise<void> {
    return safely(input.organizationId, 'whatsapp.message.received', async () => {
      if (!input.phoneNumberId) return;
      if (input.phoneNumberId !== (await agencyPhoneNumberId(input.organizationId))) return;
      const customers = await prisma.socialCustomer.findMany({
        where: { organizationId: input.organizationId, deletedAt: null, whatsappPhone: { not: null } },
        select: { id: true, whatsappPhone: true },
      });
      for (const customer of customers) {
        if (toWaId(customer.whatsappPhone) !== input.waId) continue;
        await publishPortalEvent(input.organizationId, 'whatsapp.message.received', customer.id, {
          message: { ...input.message, createdAt: input.message.createdAt.toISOString() },
          phone: customer.whatsappPhone,
        });
      }
    });
  },
};
