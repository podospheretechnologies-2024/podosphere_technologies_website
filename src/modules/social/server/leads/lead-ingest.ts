import 'server-only';
import type { Prisma, SocialIntegration, SocialLead } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { assignNew } from '../assign/assign-engine';
import { computeLeadScore, scoreReasonsToJson } from '../inbox/lead-score';
import { metaTime } from '../inbox/store-inbound';
import { alertNewLead } from '../notifications/chat-alert';
import { portalEvents } from '../ops-portal/portal-events.service';
import { podoCrmLeadSyncService } from '../podocrm/podocrm-lead-sync.service';
import { leadWhatsAppService } from '../whatsapp/lead-whatsapp.service';
import { toWaId } from '../whatsapp/wa-id';
import { leadFormService } from './lead-form.service';
import { errorText, getLeadFields, readLeadData, type GraphLead } from './lead-graph';

/** Lead forms belong to a Page, also when the ad ran on Instagram. */
const SOURCE = 'facebook';
/** A lead older than this is history: nobody is messaged or told about it any more. */
const NEW_LEAD_MS = 24 * 60 * 60 * 1000;
/** A lead that reached us late is still given to someone this long after the person sent the form. */
const GIVE_LEAD_MS = 48 * 60 * 60 * 1000;
const READ_LIMIT_MS = 8_000;

interface LeadBase {
  organizationId: string;
  customerId: string | null;
  pageId: string;
  leadgenId: string;
}

export type IngestLeadInput =
  | (LeadBase & { mode: 'webhook'; webhookValue?: Record<string, unknown> })
  /** `lead` comes from the form's list, so it is not read again. */
  | (CatchUpInput & { mode: 'catchup' });

export interface IngestedLead {
  leadId: string;
  created: boolean;
}

interface LeadDetails {
  name: string | null;
  email: string | null;
  phone: string | null;
  /** Answers, consents, ad and campaign names, merged into the lead's payload. */
  extra: Record<string, unknown>;
}

const CHECKED = new Set<unknown>([true, 1, '1', 'true']);

/** The person's answers from a lead as Meta gives it. */
function readLead(lead: GraphLead): LeadDetails {
  const answers: Record<string, string> = {};
  for (const field of lead.field_data ?? []) {
    const value = field.values?.[0]?.trim();
    if (value) answers[field.name.toLowerCase()] = value;
  }
  const pick = (test: (key: string) => boolean) =>
    Object.entries(answers).find(([key]) => test(key))?.[1] ?? null;
  const fullName =
    pick((key) => key === 'full_name' || key === 'name') ??
    ([answers.first_name, answers.last_name].filter(Boolean).join(' ') || null);

  const extra: Record<string, unknown> = { ...lead, answers };
  delete extra.field_data;
  delete extra.custom_disclaimer_responses;
  const consents = (lead.custom_disclaimer_responses ?? []).flatMap((item) =>
    item.checkbox_key ? [{ key: item.checkbox_key, agreed: CHECKED.has(item.is_checked) }] : []
  );
  if (consents.length > 0) extra.consents = consents;
  return {
    name: fullName ?? pick((key) => key.includes('name')),
    email: pick((key) => key.includes('email')),
    phone: pick(
      (key) => key.includes('phone') || key.includes('mobile') || key.includes('whatsapp')
    ),
    extra,
  };
}

const firstText = (...values: unknown[]): string | null =>
  values.find((value): value is string => typeof value === 'string') ?? null;

/** The columns of a lead, from its details and what the webhook said. */
function leadFields(
  input: LeadBase,
  value: Record<string, unknown>,
  details: LeadDetails | null,
  formName: string | null
) {
  const payload = JSON.parse(
    JSON.stringify({
      // Moving a Page to another client finds its leads by this id.
      page_id: input.pageId,
      ...value,
      ...details?.extra,
      ...(formName ? { form_name: formName } : {}),
    })
  ) as Prisma.InputJsonObject;
  const name = details?.name ?? firstText(value.full_name, value.name);
  const email = details?.email ?? firstText(value.email);
  const phone = details?.phone ?? firstText(value.phone_number, value.phone);
  const { score, reasons } = computeLeadScore({ stage: 'new', name, email, phone, payload });
  const formId = payload.form_id ? String(payload.form_id).slice(0, 64) : null;
  return {
    contact: { name, email, phone, waId: toWaId(phone), formId },
    rest: { payload, score, scoreReasons: scoreReasonsToJson(reasons), scoredAt: new Date() },
    reasons,
  };
}

const isDuplicate = (error: unknown) => (error as { code?: unknown } | null)?.code === 'P2002';
const isFresh = (createdAt: Date) => Date.now() - createdAt.getTime() < NEW_LEAD_MS;

/** For a lead whose webhook came late or never. */
function giveLateLead(lead: SocialLead): void {
  if (Date.now() - lead.createdAt.getTime() >= GIVE_LEAD_MS) return;
  void assignNew({ kind: 'lead', id: lead.id, customerId: lead.customerId });
}

/** When the person sent the form: the first time Meta gives that makes sense, else now. */
function sentAt(...times: unknown[]): Date {
  for (const time of times) {
    const date = metaTime(time) ?? new Date(typeof time === 'string' ? time : NaN);
    if (date.getTime() <= Date.now()) return date;
  }
  return new Date();
}

/** Meta waits for our answer to the webhook, so all tries together get READ_LIMIT_MS. */
async function readInTime(
  organizationId: string,
  page: SocialIntegration | null,
  leadgenId: string
): Promise<LeadDetails | null> {
  const signal = AbortSignal.timeout(READ_LIMIT_MS);
  const timeIsUp = new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Meta took too long')), { once: true });
  });
  try {
    const read = readLeadData(organizationId, page, (token) =>
      getLeadFields<GraphLead>(leadgenId, token, {}, signal)
    );
    return readLead(await Promise.race([read, timeIsUp]));
  } catch (error) {
    console.error(`[leads] could not read lead ${leadgenId}: ${errorText(error)}`);
    return null;
  }
}

/**
 * Meta's leadgen webhook only carries ids. The person's answers (name, phone, email) have to be
 * read from the lead itself (needs the leads_retrieval permission). A lead we may not read, or not
 * in time, is still saved, without contact details; the catch-up fills them in later.
 */
async function ingestFromWebhook(
  input: LeadBase & { webhookValue?: Record<string, unknown> }
): Promise<IngestedLead> {
  const { organizationId, customerId, pageId, leadgenId, webhookValue = {} } = input;
  const page = await prisma.socialIntegration.findFirst({
    where: { organizationId, internalId: pageId, providerIdentifier: 'facebook', deletedAt: null },
  });
  const details = await readInTime(organizationId, page, leadgenId);
  const formId = details?.extra.form_id ?? webhookValue.form_id;
  const formName = page && formId ? await leadFormService.knownName(page.id, String(formId)) : null;
  if (page && formId && !formName) void leadFormService.learnForm(page, String(formId));
  const { contact, rest, reasons } = leadFields(input, webhookValue, details, formName);

  const key = { organizationId, source: SOURCE, externalId: leadgenId };
  const createdAt = sentAt(details?.extra.created_time, webhookValue.created_time);
  let created = true;
  let lead: SocialLead;
  try {
    lead = await prisma.socialLead.create({
      data: {
        ...key,
        customerId,
        stage: 'new',
        ...contact,
        ...rest,
        createdAt,
        // A webhook that comes a day late brings history, like the catch-up.
        catchUpAt: isFresh(createdAt) ? null : new Date(),
      },
    });
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    created = false;
    lead = await prisma.socialLead.update({
      where: { organizationId_source_externalId: key },
      data: {
        // A repeat that could not be read must not wipe what we know.
        ...(details ? rest : {}),
        ...Object.fromEntries(Object.entries(contact).filter(([, known]) => known)),
      },
    });
  }

  if (!isFresh(lead.createdAt)) {
    if (created) giveLateLead(lead);
    return { leadId: lead.id, created };
  }
  let isNew = created;
  if (lead.catchUpAt) {
    // The catch-up was first, and told nobody. Whoever clears the mark does it now, once.
    const claimed = await prisma.socialLead.updateMany({
      where: { id: lead.id, catchUpAt: { not: null } },
      data: { catchUpAt: null },
    });
    if (claimed.count === 0) return { leadId: lead.id, created };
    lead = { ...lead, catchUpAt: null };
    isNew = true;
  }

  // None of these hold up the answer to Meta.
  if (isNew) {
    void assignNew({ kind: 'lead', id: lead.id, customerId: lead.customerId });
    void alertNewLead(organizationId, lead.customerId, SOURCE, lead.id).catch((error) =>
      console.error('[leads] new_lead notify failed', error)
    );
    // Welcome template and team alert on WhatsApp.
    void leadWhatsAppService.onNewLead(lead.id);
    void portalEvents.leadCreated(organizationId, lead.id, pageId);
  }
  if (!lead.crmSyncedAt) void pushToCrm(lead, reasons);
  return { leadId: lead.id, created };
}

/** When PodoCRM is set to get this lead. A failed push is tried again by retryFailedPushes. */
async function pushToCrm(lead: SocialLead, scoreReasons: string[]): Promise<void> {
  try {
    if (!(await podoCrmLeadSyncService.mayAutoPush(lead.organizationId, lead))) return;
    await podoCrmLeadSyncService.pushOnce(lead, scoreReasons);
  } catch (error) {
    console.error(`[leads] CRM push failed: ${errorText(error)}`);
  }
}

type CatchUpInput = LeadBase & { lead: GraphLead; formName: string; createdAt: Date };

/** What the webhook could not read of a lead, from the form's list. Never changes what is there. */
async function fillGaps(
  lead: SocialLead,
  { contact, rest }: ReturnType<typeof leadFields>
): Promise<void> {
  const known = lead.payload as Prisma.JsonObject;
  const payload = { ...rest.payload, ...known } as Prisma.InputJsonObject;
  const gaps = {
    ...(lead.name ? {} : { name: contact.name }),
    ...(lead.email ? {} : { email: contact.email }),
    ...(lead.phone ? {} : { phone: contact.phone, waId: contact.waId }),
    ...(lead.formId ? {} : { formId: contact.formId }),
  };
  const nothingNew =
    Object.keys(payload).length === Object.keys(known).length &&
    Object.values(gaps).every((value) => !value);
  if (nothingNew) return;
  const { name, email, phone, stage } = { ...lead, ...gaps };
  const { score, reasons } = computeLeadScore({ stage, name, email, phone, payload });
  await prisma.socialLead.update({
    where: { id: lead.id },
    data: {
      ...gaps,
      payload,
      score,
      scoreReasons: scoreReasonsToJson(reasons),
      scoredAt: new Date(),
    },
  });
}

/**
 * Saves the lead, and gives a recent one to someone in the team where that is switched on. Nothing
 * goes to WhatsApp, the portal or PodoCRM: the person filled the form some time ago. `catchUpAt` keeps the CRM retry away from it too.
 */
async function ingestFromCatchUp(input: CatchUpInput): Promise<IngestedLead> {
  const { organizationId, customerId, leadgenId, createdAt } = input;
  const key = { organizationId, source: SOURCE, externalId: leadgenId };
  const value = { leadgen_id: leadgenId };
  const fields = leadFields(input, value, readLead(input.lead), input.formName);
  const { contact, rest } = fields;
  const findLead = async () => {
    const lead = await prisma.socialLead.findUnique({
      where: { organizationId_source_externalId: key },
    });
    if (lead) await fillGaps(lead, fields);
    return lead;
  };
  const existing = await findLead();
  if (existing) return { leadId: existing.id, created: false };

  try {
    const lead = await prisma.socialLead.create({
      data: {
        ...key,
        customerId,
        stage: 'new',
        ...contact,
        ...rest,
        createdAt,
        catchUpAt: new Date(),
      },
    });
    giveLateLead(lead);
    return { leadId: lead.id, created: true };
  } catch (error) {
    // The webhook came in at this very moment.
    const lead = isDuplicate(error) ? await findLead() : null;
    if (!lead) throw error;
    return { leadId: lead.id, created: false };
  }
}

/** Saves a lead from a Meta lead form, once, whether its webhook or the catch-up brings it. */
export function ingestLead(input: IngestLeadInput): Promise<IngestedLead> {
  return input.mode === 'webhook' ? ingestFromWebhook(input) : ingestFromCatchUp(input);
}
