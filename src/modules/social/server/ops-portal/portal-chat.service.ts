import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { crmChatLink } from '../podocrm/crm-chat-link';
import { agencyPhoneNumberId } from '../whatsapp/agency-number';
import { toWaId } from '../whatsapp/wa-id';
import { whatsappService, WhatsAppWindowError } from '../whatsapp/whatsapp.service';
import { opsAudit } from './ops-portal.audit';
import type { SendMessageBody } from './ops-portal.schema';

const WINDOW_MS = 24 * 60 * 60 * 1000;
const OUTSIDE_WINDOW =
  'Free text can only be sent within 24 hours of the client’s last message. Send a template instead.';

interface MessageRow {
  id: string;
  direction: string;
  type: string;
  body: string;
  status: string | null;
  timestamp: Date;
}

function toThreadMessage(row: MessageRow) {
  return {
    id: row.id,
    direction: row.direction === 'inbound' ? ('in' as const) : ('out' as const),
    type: row.type,
    text: row.body,
    status: row.status,
    createdAt: row.timestamp.toISOString(),
  };
}

async function loadClient(organizationId: string, customerId: string) {
  const customer = await prisma.socialCustomer.findFirst({
    where: { id: customerId, organizationId, deletedAt: null },
    select: { id: true, whatsappPhone: true },
  });
  if (!customer) throw new HttpError(404, 'Client not found');
  return { ...customer, waId: toWaId(customer.whatsappPhone) };
}

interface PersonChat {
  id: string;
  foreign: boolean;
}

/**
 * This person's chats that can hold messages of the agency number: the workspace's own one, and
 * older ones from when a person had a single chat for all numbers. A chat filed under a different
 * client is `foreign`: only messages known to have used the agency number may be shown from it.
 */
async function findChats(
  organizationId: string,
  customerId: string,
  waId: string | null
): Promise<PersonChat[]> {
  if (!waId) return [];
  // The agency number itself can be the one whose chats PodoCRM brings; its chats then carry its id.
  const crm = await crmChatLink(await agencyPhoneNumberId(organizationId), organizationId);
  const rows = await prisma.whatsAppConversation.findMany({
    where: { organizationId, waId, crmNumberId: { in: ['', ...(crm ? [crm.crmNumberId] : [])] } },
    select: { id: true, customerId: true, crmNumberId: true },
  });
  return rows.map((row) => ({
    id: row.id,
    foreign: !row.crmNumberId && Boolean(row.customerId) && row.customerId !== customerId,
  }));
}

/**
 * Which rows of the chat belong to the agency thread: those sent or received on the agency number,
 * plus older rows that never recorded a number (not from another client's chat). With no agency
 * number only those older rows remain: a recorded number is then someone else's. Null means
 * nothing may be shown.
 */
export function threadFilter(
  agencyNumberId: string | null,
  foreign: boolean
): Prisma.WhatsAppMessageWhereInput | null {
  if (!agencyNumberId) return foreign ? null : { phoneNumberId: null };
  if (foreign) return { phoneNumberId: agencyNumberId };
  return { OR: [{ phoneNumberId: agencyNumberId }, { phoneNumberId: null }] };
}

/** The agency thread over all of the person's chats; null when nothing may be shown. */
function threadWhere(
  organizationId: string,
  agencyNumberId: string | null,
  chats: PersonChat[]
): Prisma.WhatsAppMessageWhereInput | null {
  const parts = chats.flatMap(({ id, foreign }) => {
    const filter = threadFilter(agencyNumberId, foreign);
    return filter ? [{ conversationId: id, ...filter }] : [];
  });
  return parts.length ? { organizationId, OR: parts } : null;
}

/** When the client last wrote to the agency number, which is what opens Meta's 24h window. */
async function lastAgencyInbound(
  organizationId: string,
  agencyNumberId: string,
  chats: PersonChat[]
): Promise<Date | null> {
  const latest = (from: PersonChat[], where: Prisma.WhatsAppMessageWhereInput) =>
    prisma.whatsAppMessage.findFirst({
      where: { organizationId, conversationId: { in: from.map(({ id }) => id) }, ...where },
      orderBy: { timestamp: 'desc' },
      select: { timestamp: true },
    });
  const onAgency = await latest(chats, { direction: 'inbound', phoneNumberId: agencyNumberId });
  if (onAgency) return onAgency.timestamp;
  // Older rows count only while their chat has no row at all that says which number it used.
  const own = chats.filter(({ foreign }) => !foreign);
  if (await latest(own, { phoneNumberId: { not: null } })) return null;
  return (await latest(own, { direction: 'inbound' }))?.timestamp ?? null;
}

async function replyWindow(
  organizationId: string,
  agencyNumberId: string | null,
  chats: PersonChat[]
): Promise<Date | null> {
  if (!agencyNumberId || chats.length === 0) return null;
  return windowEnd(await lastAgencyInbound(organizationId, agencyNumberId, chats));
}

const MAX_SAME_INSTANT = 200;

/** Newest first. A page never splits messages sharing a timestamp, so `before` alone is exact. */
async function pageMessages(
  base: Prisma.WhatsAppMessageWhereInput,
  page: { before?: string; beforeId?: string; limit: number }
) {
  const before = page.before ? new Date(page.before) : null;
  const cursor = !before
    ? {}
    : page.beforeId
      ? { OR: [{ timestamp: { lt: before } }, { timestamp: before, id: { lt: page.beforeId } }] }
      : { timestamp: { lt: before } };
  const rows = await prisma.whatsAppMessage.findMany({
    // Both the number filter and the cursor may use OR, so they are combined with AND.
    where: { AND: [base, cursor] },
    orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
    take: page.limit + 1,
  });
  if (rows.length <= page.limit) return { rows, hasMore: false };

  const kept = rows.slice(0, page.limit);
  const last = kept[kept.length - 1];
  if (rows[page.limit].timestamp.getTime() !== last.timestamp.getTime()) {
    return { rows: kept, hasMore: true };
  }
  const sameInstant = await prisma.whatsAppMessage.findMany({
    where: { AND: [base, { timestamp: last.timestamp, id: { lt: last.id } }] },
    orderBy: { id: 'desc' },
    take: MAX_SAME_INSTANT,
  });
  const older = await prisma.whatsAppMessage.findFirst({
    where: { AND: [base, { timestamp: { lt: last.timestamp } }] },
    select: { id: true },
  });
  return { rows: [...kept, ...sameInstant], hasMore: Boolean(older) };
}

function windowEnd(lastInboundAt: Date | null | undefined): Date | null {
  if (!lastInboundAt) return null;
  const end = new Date(lastInboundAt.getTime() + WINDOW_MS);
  return end.getTime() > Date.now() ? end : null;
}

export const portalChatService = {
  async thread(
    organizationId: string,
    customerId: string,
    page: { before?: string; beforeId?: string; limit: number }
  ) {
    const client = await loadClient(organizationId, customerId);
    const [configured, agencyNumberId, chats] = await Promise.all([
      whatsappService.agencyConfigured(organizationId),
      agencyPhoneNumberId(organizationId),
      findChats(organizationId, client.id, client.waId),
    ]);
    const where = threadWhere(organizationId, agencyNumberId, chats);
    const { rows, hasMore } = where
      ? await pageMessages(where, page)
      : { rows: [], hasMore: false };
    const expires = configured ? await replyWindow(organizationId, agencyNumberId, chats) : null;
    return {
      configured,
      phone: client.whatsappPhone,
      canSendFreeText: Boolean(expires),
      windowExpiresAt: expires?.toISOString() ?? null,
      messages: rows.reverse().map(toThreadMessage),
      hasMore,
    };
  },

  async templates(organizationId: string, options: { fresh?: boolean } = {}) {
    const templates = await whatsappService.agencyTemplates(organizationId, options);
    return templates
      .filter(
        (template) =>
          template.status === 'APPROVED' &&
          // The portal only sends body variables, so these could never be sent from there.
          !template.unsupportedReason &&
          template.headerFormat !== 'DOCUMENT' &&
          template.buttonUrlParamCount === 0
      )
      .map((template) => ({
        name: template.name,
        language: template.language,
        category: template.category ?? null,
        bodyText: template.body || null,
        variableCount: template.variables.length,
      }));
  },

  async send(
    ctx: { organizationId: string; apiClientId: string },
    customerId: string,
    body: SendMessageBody
  ) {
    const { organizationId } = ctx;
    const client = await loadClient(organizationId, customerId);
    if (!client.waId) throw new HttpError(422, 'This client has no WhatsApp number');
    if (!(await whatsappService.agencyConfigured(organizationId))) {
      throw new HttpError(422, 'The agency WhatsApp number is not set up in Podo Social');
    }
    if ('text' in body) {
      const [agencyNumberId, chats] = await Promise.all([
        agencyPhoneNumberId(organizationId),
        findChats(organizationId, client.id, client.waId),
      ]);
      if (!(await replyWindow(organizationId, agencyNumberId, chats))) {
        throw new HttpError(409, OUTSIDE_WINDOW);
      }
    }

    let sent;
    try {
      sent = await whatsappService.sendFromAgency(
        organizationId,
        'text' in body
          ? { type: 'text', to: client.waId, text: body.text }
          : {
              type: 'template',
              to: client.waId,
              templateName: body.template.name,
              language: body.template.language,
              variables: body.template.variables,
            },
        { senderName: body.sentBy ?? 'Operations portal' }
      );
    } catch (error) {
      // Meta knows the window better than we do (it is per business number).
      if (error instanceof WhatsAppWindowError) throw new HttpError(409, OUTSIDE_WINDOW);
      throw error;
    }

    await opsAudit({
      organizationId,
      action: 'ops_portal.whatsapp_send',
      targetType: 'customer',
      targetId: client.id,
      metadata: {
        sentBy: body.sentBy ?? null,
        apiClientId: ctx.apiClientId,
        messageId: sent.message.id,
      },
    });
    return toThreadMessage(sent.message);
  },
};
