import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import type { prisma } from '@/shared/lib/prisma';
import { ASSIGN_CHANNEL_LABELS, type AssignChannel } from '../../config/chat-assign';
import { WEBSITE_PLATFORM } from '../../config/website-chat';
import { toWaId } from '../whatsapp/wa-id';
import { countryOfContact, countryOfLead, type AssignSubject } from './assign-match';

export type AssignKind = 'thread' | 'whatsapp' | 'lead';
/** Reads work the same inside and outside a transaction. */
export type Db = Prisma.TransactionClient | typeof prisma;

export interface SubjectRow {
  organizationId: string;
  customerId: string | null;
  assigneeId: string | null;
  /** Brought by the linked CRM, which has its own owner for it. */
  fromCrm: boolean;
  /** The person's WhatsApp id: their lead and their chat then get the same owner. */
  waId: string | null;
  subject: AssignSubject;
  /** For the alert to the person who gets it. */
  what: string;
  link: string;
}

const MESSAGES_READ = 5;
const LEAD_NAME_KEYS = ['form_name', 'campaign_name', 'adset_name', 'ad_name', 'headline', 'body'];

const inboundOf = {
  where: { direction: 'inbound' },
  select: { body: true },
  take: MESSAGES_READ,
};

/** Meta's own questions about the person. Their name or address says nothing about a product. */
const PERSON_KEYS = new Set([
  'name',
  'full_name',
  'first_name',
  'last_name',
  'email',
  'work_email',
  'phone',
  'phone_number',
  'work_phone_number',
  'whatsapp_number',
]);

/** The person's id in a `whatsapp_ad` lead: a second client's lead has the client behind it. */
const adLeadWaId = (externalId: string) => externalId.split(':')[0];

function named(name: string | null, fallback: string): string {
  return name?.trim() || fallback;
}

async function loadThread(db: Db, id: string): Promise<SubjectRow | null> {
  const row = await db.socialInboxThread.findUnique({
    where: { id },
    select: {
      organizationId: true,
      customerId: true,
      assigneeId: true,
      platform: true,
      contactName: true,
      messages: { ...inboundOf, orderBy: { createdAt: 'desc' } },
    },
  });
  if (!row) return null;
  const { messages, platform, contactName, ...owner } = row;
  // Alerts outlive a website chat that its visitor deletes, so they hold no name.
  const website = platform === WEBSITE_PLATFORM;
  const channel = platform as AssignChannel;
  return {
    ...owner,
    fromCrm: false,
    waId: null,
    subject: {
      channels: [channel],
      country: null,
      texts: messages.map(({ body }) => body),
    },
    what: website
      ? 'a website chat'
      : `the chat with ${named(contactName, 'someone')} on ${ASSIGN_CHANNEL_LABELS[channel] ?? platform}`,
    link: `/dashboard/social/inbox?thread=${id}`,
  };
}

async function loadWhatsApp(db: Db, id: string): Promise<SubjectRow | null> {
  const row = await db.whatsAppConversation.findUnique({
    where: { id },
    select: {
      organizationId: true,
      customerId: true,
      assigneeId: true,
      waId: true,
      crmNumberId: true,
      contactName: true,
      adSourceId: true,
      adHeadline: true,
      messages: { ...inboundOf, orderBy: { timestamp: 'desc' } },
    },
  });
  if (!row) return null;
  const { organizationId, customerId, assigneeId, waId } = row;
  return {
    organizationId,
    customerId,
    assigneeId,
    fromCrm: row.crmNumberId !== '',
    waId,
    subject: {
      channels: row.adSourceId ? ['whatsapp_ad', 'whatsapp'] : ['whatsapp'],
      country: countryOfContact(waId),
      texts: [row.adHeadline ?? '', ...row.messages.map(({ body }) => body)],
    },
    what: `the WhatsApp chat with ${named(row.contactName, 'someone new')}`,
    link: `/dashboard/social/whatsapp?chat=${id}`,
  };
}

async function loadLead(db: Db, id: string): Promise<SubjectRow | null> {
  const row = await db.socialLead.findUnique({
    where: { id },
    select: {
      organizationId: true,
      customerId: true,
      assigneeId: true,
      source: true,
      externalId: true,
      name: true,
      email: true,
      phone: true,
      waId: true,
      payload: true,
    },
  });
  if (!row) return null;
  const { organizationId, customerId, assigneeId } = row;
  const payload = (row.payload ?? {}) as Record<string, unknown>;
  const answers = Object.fromEntries(
    Object.entries((payload.answers ?? {}) as Record<string, unknown>).flatMap(([key, value]) =>
      typeof value === 'string' ? [[key, value]] : []
    )
  );
  const person = [row.name, row.email, row.phone];
  const aboutProduct = Object.entries(answers).flatMap(([key, answer]) =>
    PERSON_KEYS.has(key.toLowerCase()) || person.includes(answer) ? [] : [answer]
  );
  const fromAd = row.source === 'whatsapp_ad';
  const adPerson = fromAd && row.externalId ? adLeadWaId(row.externalId) : null;
  return {
    organizationId,
    customerId,
    assigneeId,
    fromCrm: false,
    waId: row.waId ?? adPerson ?? toWaId(row.phone),
    subject: {
      channels: fromAd ? ['whatsapp_ad', 'whatsapp'] : ['lead_form'],
      country: adPerson ? countryOfContact(adPerson) : countryOfLead(answers, row.phone),
      texts: [
        ...LEAD_NAME_KEYS.map((key) => payload[key]).filter(
          (value): value is string => typeof value === 'string'
        ),
        ...aboutProduct,
      ],
    },
    what: `the lead ${named(row.name, 'without a name')}`,
    link: `/dashboard/social/leads?lead=${id}`,
  };
}

const LOAD = { thread: loadThread, whatsapp: loadWhatsApp, lead: loadLead };

export function loadSubject(db: Db, kind: AssignKind, id: string): Promise<SubjectRow | null> {
  return LOAD[kind](db, id);
}

/** Who already handles this person for this client, the newest first: on WhatsApp or as a lead. */
export async function findTwinOwners(
  db: Db,
  { organizationId, customerId, waId }: Pick<SubjectRow, 'organizationId' | 'customerId' | 'waId'>,
  self?: { id: string }
): Promise<string[]> {
  if (!waId || !customerId) return [];
  const [chats, leads] = await Promise.all([
    db.whatsAppConversation.findMany({
      where: { organizationId, customerId, waId, assigneeId: { not: null } },
      select: { id: true, assigneeId: true, assignedAt: true },
    }),
    db.socialLead.findMany({
      where: {
        organizationId,
        customerId,
        assigneeId: { not: null },
        OR: [
          { waId },
          { source: 'whatsapp_ad', externalId: { in: [waId, `${waId}:${customerId}`] } },
        ],
      },
      select: { id: true, assigneeId: true, assignedAt: true },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);
  return [...chats, ...leads]
    .filter(({ id }) => id !== self?.id)
    .sort((a, b) => (b.assignedAt?.getTime() ?? 0) - (a.assignedAt?.getTime() ?? 0))
    .flatMap(({ assigneeId }) => assigneeId ?? []);
}
