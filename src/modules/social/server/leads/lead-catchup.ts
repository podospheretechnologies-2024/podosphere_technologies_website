import 'server-only';
import type { SocialIntegration, SocialLeadForm } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { GraphApiError, type GraphList } from '../integrations/providers/meta/graph-client';
import { notificationService } from '../notifications/notification.service';
import { leadFormService } from './lead-form.service';
import { errorText, getLeadFields, readLeadData, type GraphLead } from './lead-graph';
import { ingestLead } from './lead-ingest';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const FORMS_PER_PAGE = 20;
const LEADS_PER_CALL = 100;
const MAX_CALLS = 3;
const FIRST_LOOK_BACK_MS = 7 * DAY_MS;
const MAX_LOOK_BACK_MS = 30 * DAY_MS;
/** The webhook of a lead this young may still be on its way. */
const TOO_NEW_MS = 30 * MINUTE_MS;

/**
 * Pages as the webhook sees them: when two workspaces have connected the same Page, its leads go to
 * one of them, always the same. Nothing is read when that one is off or waits for a reconnect.
 */
async function workingPages(): Promise<SocialIntegration[]> {
  const pages = await prisma.socialIntegration.findMany({
    where: { providerIdentifier: 'facebook', deletedAt: null },
    orderBy: { id: 'asc' },
  });
  const owners = new Map<string, SocialIntegration>();
  for (const page of pages) {
    if (!owners.has(page.internalId)) owners.set(page.internalId, page);
  }
  return [...owners.values()].filter((page) => !page.disabled && !page.refreshNeeded);
}

/** Running forms first, then the ones that waited longest, so every form gets its turn. */
function nextForms(forms: SocialLeadForm[]): SocialLeadForm[] {
  const waiting = (form: SocialLeadForm) => form.lastCatchUpAt?.getTime() ?? 0;
  const off = (form: SocialLeadForm) => (form.status === 'ACTIVE' ? 0 : 1);
  return [...forms]
    .sort((a, b) => off(a) - off(b) || waiting(a) - waiting(b))
    .slice(0, FORMS_PER_PAGE);
}

/**
 * Leads of a form after `since`, from the place where the last run stopped. `complete` is false
 * when there are more than we may read; `after` is the place to go on from.
 */
async function readLeads(
  page: SocialIntegration,
  form: SocialLeadForm,
  since: Date
): Promise<{ leads: GraphLead[]; complete: boolean; after?: string }> {
  const filtering = JSON.stringify([
    {
      field: 'time_created',
      operator: 'GREATER_THAN',
      value: Math.floor(since.getTime() / 1000),
    },
  ]);
  return readLeadData(page.organizationId, page, async (token) => {
    const leads: GraphLead[] = [];
    let after = form.catchUpAfter ?? undefined;
    for (let call = 0; call < MAX_CALLS; call += 1) {
      const list = await getLeadFields<GraphList<GraphLead>>(`${form.formId}/leads`, token, {
        filtering,
        limit: LEADS_PER_CALL,
        ...(after ? { after } : {}),
      });
      leads.push(...(list.data ?? []));
      after = list.paging?.next ? list.paging.cursors?.after : undefined;
      if (!after) return { leads, complete: !list.paging?.next };
    }
    return { leads, complete: false, after };
  });
}

/** Saves the leads of one form that we do not have yet. Returns how many. */
async function catchUpForm(
  page: SocialIntegration,
  form: SocialLeadForm,
  now: Date
): Promise<number> {
  // A list that is read in parts keeps its start, or its place in the list would mean another lead.
  const since =
    form.catchUpAfter && form.catchUpCursor
      ? form.catchUpCursor
      : new Date(
          Math.max(
            form.catchUpCursor?.getTime() ?? now.getTime() - FIRST_LOOK_BACK_MS,
            now.getTime() - MAX_LOOK_BACK_MS
          )
        );
  const until = new Date(now.getTime() - TOO_NEW_MS);
  // Leads that came in while we read a list in parts may stand before our place in it.
  const readUntil = (form.catchUpAfter && form.catchUpUntil) || until;
  const { leads, complete, after } = await readLeads(page, form, since);
  let recovered = 0;
  for (const lead of leads) {
    const createdAt = new Date(lead.created_time ?? '');
    if (!lead.id || !(createdAt <= until)) continue;
    const { created } = await ingestLead({
      mode: 'catchup',
      organizationId: page.organizationId,
      customerId: page.customerId,
      pageId: page.internalId,
      leadgenId: lead.id,
      lead: { ...lead, form_id: lead.form_id ?? form.formId },
      formName: form.name,
      createdAt,
    });
    if (created) recovered += 1;
  }
  await prisma.socialLeadForm.update({
    where: { id: form.id },
    data: {
      lastCatchUpAt: now,
      ...(complete
        ? { catchUpCursor: readUntil, catchUpAfter: null, catchUpUntil: null, lastError: null }
        : {
            catchUpCursor: since,
            catchUpAfter: after ?? null,
            catchUpUntil: after ? readUntil : null,
            lastError: `More than ${leads.length} leads since the last check, the next run reads on`,
          }),
    },
  });
  return recovered;
}

/** The token or the whole Page is the problem, so the other forms would fail too. */
const stopsPage = (error: unknown) =>
  error instanceof GraphApiError &&
  (error.isAuthError || error.isRateLimitError || error.isPermissionError);

/** Meta no longer knows the saved place: the next run reads the list from its start again. */
const lostPlace = (error: unknown) => error instanceof GraphApiError && error.code === 100;

async function catchUpPage(page: SocialIntegration, now: Date): Promise<number> {
  let recovered = 0;
  for (const form of nextForms(await leadFormService.syncForms(page))) {
    try {
      recovered += await catchUpForm(page, form, now);
    } catch (error) {
      console.warn(`[leads] catch-up of form ${form.formId} failed: ${errorText(error)}`);
      await prisma.socialLeadForm.update({
        where: { id: form.id },
        data: {
          lastCatchUpAt: now,
          lastError: errorText(error),
          ...(lostPlace(error) ? { catchUpAfter: null, catchUpUntil: null } : {}),
        },
      });
      if (stopsPage(error)) break;
    }
  }
  return recovered;
}

/**
 * Worker job: finds the leads of our Pages whose webhook never came, and saves them. They go
 * nowhere else by themselves; each client's team gets one line in the bell.
 */
export async function catchUpLeads(now = new Date()): Promise<{ recovered: number }> {
  const perClient = new Map<string, { page: SocialIntegration; count: number }>();
  for (const page of await workingPages()) {
    try {
      const count = await catchUpPage(page, now);
      const client = `${page.organizationId}:${page.customerId ?? ''}`;
      const before = perClient.get(client)?.count ?? 0;
      if (count > 0) perClient.set(client, { page, count: before + count });
    } catch (error) {
      // Often a Page whose login may not read leads. The other Pages go on.
      console.warn(`[leads] catch-up of Page ${page.internalId} failed: ${errorText(error)}`);
    }
  }

  let recovered = 0;
  for (const { page, count } of perClient.values()) {
    recovered += count;
    const leads = count === 1 ? '1 lead was' : `${count} leads were`;
    await notificationService
      .create({
        organizationId: page.organizationId,
        type: 'new_lead',
        content: `${leads} recovered from Meta. No WhatsApp or CRM message was sent for ${count === 1 ? 'it' : 'them'}.`,
        link: '/dashboard/social/leads',
        customerId: page.customerId,
        email: false,
      })
      .catch((error) => console.error('[leads] recovered notify failed', error));
  }
  return { recovered };
}
