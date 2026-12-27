import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { computeLeadScore, scoreReasonsToJson } from '../inbox/lead-score';
import { notificationService } from '../notifications/notification.service';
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

interface LeadBase {
  organizationId: string;
  customerId: string | null;
  pageId: string;
  leadgenId: string;
}

export type IngestLeadInput =
  | (LeadBase & { mode: 'webhook'; webhookValue?: Record<string, unknown> })
  /** `lead` comes from the form's list, so it is not read again. */
  | (LeadBase & { mode: 'catchup'; lead: GraphLead; formName: string; createdAt: Date });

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

/**
 * Meta's leadgen webhook only carries ids. The person's answers (name, phone, email) have to be
 * read from the lead itself (needs the leads_retrieval permission). A lead we may not read is
 * still saved, without contact details.
 */
async function ingestFromWebhook(
  input: LeadBase & { webhookValue?: Record<string, unknown> }
): Promise<IngestedLead> {
  const { organizationId, customerId, pageId, leadgenId, webhookValue = {} } = input;
  const page = await prisma.socialIntegration.findFirst({
    where: { organizationId, internalId: pageId, providerIdentifier: 'facebook', deletedAt: null },
  });
  let details: LeadDetails | null = null;
  try {
    details = readLead(
      await readLeadData(organizationId, page, (token) =>
        getLeadFields<GraphLead>(leadgenId, token)
      )
    );
  } catch (error) {
    console.error(`[leads] could not read lead ${leadgenId}: ${errorText(error)}`);
  }
  const formId = details?.extra.form_id ?? webhookValue.form_id;
  const formName = page && formId ? await leadFormService.formName(page, String(formId)) : null;
  const { contact, rest, reasons } = leadFields(input, webhookValue, details, formName);

  const existing = await prisma.socialLead.findFirst({
    where: { organizationId, source: SOURCE, externalId: leadgenId },
    select: { id: true, catchUpAt: true, createdAt: true },
  });
  const lead = await prisma.socialLead.upsert({
    where: {
      organizationId_source_externalId: { organizationId, source: SOURCE, externalId: leadgenId },
    },
    create: {
      organizationId,
      customerId,
      source: SOURCE,
      externalId: leadgenId,
      stage: 'new',
      ...contact,
      ...rest,
    },
    update: {
      ...rest,
      // A repeat that could not be read must not wipe what we know.
      ...Object.fromEntries(Object.entries(contact).filter(([, known]) => known)),
    },
  });

  let isNew = !existing;
  if (existing?.catchUpAt) {
    // The catch-up was first, and told nobody. Whoever clears the mark does it now, once.
    if (Date.now() - existing.createdAt.getTime() < NEW_LEAD_MS) {
      const claimed = await prisma.socialLead.updateMany({
        where: { id: existing.id, catchUpAt: { not: null } },
        data: { catchUpAt: null },
      });
      isNew = claimed.count > 0;
    }
    if (!isNew) return { leadId: lead.id, created: false };
  }

  // None of these hold up the answer to Meta.
  if (isNew) {
    void notificationService
      .newLead(organizationId, lead.customerId, SOURCE, lead.id)
      .catch((error) => console.error('[leads] new_lead notify failed', error));
    // Welcome template and team alert on WhatsApp.
    void leadWhatsAppService.onNewLead(lead.id);
    void portalEvents.leadCreated(organizationId, lead.id, pageId);
  }
  if (!lead.crmSyncedAt) void pushToCrm(lead, reasons);
  return { leadId: lead.id, created: !existing };
}

/** When PodoCRM is set to get this client's leads. A failed push is tried again by retryFailedPushes. */
async function pushToCrm(
  lead: Awaited<ReturnType<typeof prisma.socialLead.upsert>>,
  scoreReasons: string[]
): Promise<void> {
  try {
    if (!(await podoCrmLeadSyncService.takesLeadsOf(lead.organizationId, lead.customerId))) return;
    const pushed = await podoCrmLeadSyncService.pushLead({
      organizationId: lead.organizationId,
      lead: { ...lead, scoreReasons },
    });
    await prisma.socialLead.update({
      where: { id: lead.id },
      data: {
        crmSyncedAt: new Date(),
        ...(pushed.crmExternalId ? { crmExternalId: pushed.crmExternalId } : {}),
      },
    });
  } catch (error) {
    console.error(`[leads] CRM push failed: ${errorText(error)}`);
  }
}

const isDuplicate = (error: unknown) => (error as { code?: unknown } | null)?.code === 'P2002';

/**
 * Only saves the lead. Nobody is told, and nothing goes to WhatsApp, the portal or PodoCRM: the
 * person filled the form some time ago. `catchUpAt` keeps the CRM retry away from it too.
 */
async function ingestFromCatchUp(
  input: LeadBase & { lead: GraphLead; formName: string; createdAt: Date }
): Promise<IngestedLead> {
  const { organizationId, customerId, leadgenId, createdAt } = input;
  const key = { organizationId, source: SOURCE, externalId: leadgenId };
  const findLead = () =>
    prisma.socialLead.findUnique({
      where: { organizationId_source_externalId: key },
      select: { id: true },
    });
  const existing = await findLead();
  if (existing) return { leadId: existing.id, created: false };

  const value = { leadgen_id: leadgenId };
  const { contact, rest } = leadFields(input, value, readLead(input.lead), input.formName);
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
