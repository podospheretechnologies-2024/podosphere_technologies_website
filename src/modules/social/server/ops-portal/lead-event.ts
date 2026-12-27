import 'server-only';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/shared/lib/prisma';
import { parsePortalTabsConfig } from '../../config/portal-tabs';
import { leadAnswers } from '../inbox/lead-answers';
import type { DeliverLeadJobData } from './portal-events.queue';

type PortalLink = { id: string; portalBaseUrl: string };

/** The lead, if its client is linked in the portal and shares new leads right now. */
async function findSharedLead(organizationId: string, leadId: string) {
  const lead = await prisma.socialLead.findFirst({
    where: { id: leadId, organizationId },
    include: {
      customer: { select: { portalTabs: true, deletedAt: true, opsPortalClientId: true } },
    },
  });
  if (!lead?.customer) return null;
  const { customer } = lead;
  if (!customer.opsPortalClientId || customer.deletedAt) return null;
  if (!parsePortalTabsConfig(customer.portalTabs)?.shareLeadsWithOpsPortal) return null;
  return { lead, opsPortalClientId: customer.opsPortalClientId };
}

/** What is queued for a new lead: ids only, the person's details stay in the database. */
export async function leadJob(
  organizationId: string,
  leadId: string,
  pageId: string | undefined
): Promise<DeliverLeadJobData | null> {
  const [shared, link] = await Promise.all([
    findSharedLead(organizationId, leadId),
    prisma.socialOpsPortalLink.findUnique({
      where: { organizationId },
      select: { id: true, portalBaseUrl: true },
    }),
  ]);
  if (!shared || !link) return null;
  return {
    organizationId,
    eventId: randomUUID(),
    lead: {
      id: leadId,
      pageId,
      sentAt: new Date().toISOString(),
      linkId: link.id,
      portalBaseUrl: link.portalBaseUrl,
      opsPortalClientId: shared.opsPortalClientId,
    },
  };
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

/**
 * The event as it is sent. A delivery can run up to a day later, so everything is checked again:
 * null when the switch went off, or the client or the portal is no longer the one it was queued for.
 */
export async function leadEventBody(
  { organizationId, eventId, lead: queued }: DeliverLeadJobData,
  link: PortalLink
): Promise<string | null> {
  if (link.id !== queued.linkId || link.portalBaseUrl !== queued.portalBaseUrl) return null;
  const shared = await findSharedLead(organizationId, queued.id);
  if (!shared || shared.opsPortalClientId !== queued.opsPortalClientId) return null;
  const { lead } = shared;
  const channel = queued.pageId
    ? await prisma.socialIntegration.findFirst({
        where: { organizationId, internalId: queued.pageId, deletedAt: null },
        select: { name: true },
      })
    : null;
  return JSON.stringify({
    id: eventId,
    event: 'lead.created',
    sentAt: queued.sentAt,
    organizationId,
    customerId: lead.customerId,
    opsPortalClientId: shared.opsPortalClientId,
    data: {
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
    },
  });
}
