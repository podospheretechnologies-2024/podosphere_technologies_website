import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SocialLead } from '@/generated/prisma/client';
import { decrypt } from '@/shared/lib/crypto';
import { buildSignature } from '@/shared/lib/podo-signature';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { ALL_CLIENTS_LEADS } from '../../types/podocrm-whatsapp-sync';
import { parseScoreReasons } from '../inbox/lead-score';
import { leadPushRetryRanges } from './lead-push-retry';
import { podoCrmWhatsAppSyncRepository } from './podocrm-whatsapp-sync.repository';

const SIGNED_TIMEOUT_MS = 12_000;
const RETRY_BATCH = 50;
/** A push that stopped halfway (deploy, crash) may be tried again after this. */
const PUSH_STUCK_AFTER_MS = 2 * 60 * 1000;
/** Only leads from these sources are pushed automatically when they arrive. */
const AUTO_PUSHED_SOURCES = ['facebook', 'instagram'];

export interface PodoCrmLeadPushInput {
  organizationId: string;
  lead: {
    id: string;
    source: string;
    externalId: string;
    name: string | null;
    email: string | null;
    phone: string | null;
    stage: string;
    score: number | null;
    scoreReasons: string[];
    customerId: string | null;
    payload: unknown;
    createdAt: Date;
  };
}

export interface PodoCrmLeadPushResult {
  ok: true;
  crmExternalId: string | null;
  /** Where the lead is there, when whoever sent it will not find it among the open leads. */
  crmNote: string | null;
}

const CRM_NOTES: Record<string, string> = {
  recycle_bin:
    "PodoCRM has this lead in its Recycle Bin, so it was not added again. Restore it there if it's needed.",
  deleted: 'This lead was deleted for good in PodoCRM, so it was not added again.',
};

async function signedPost(
  podocrmBaseUrl: string,
  path: string,
  syncSecretPlain: string,
  body: Record<string, unknown>,
  timeoutMs = SIGNED_TIMEOUT_MS
): Promise<Response> {
  const base = podocrmBaseUrl.replace(/\/$/, '');
  const url = path.startsWith('http') ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`;
  const rawBody = JSON.stringify(body);
  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Podo-Signature': buildSignature(syncSecretPlain, rawBody),
    },
    body: rawBody,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Nothing goes until an admin has chosen whose leads PodoCRM gets. */
function scopeTakesLead(link: { leadScope: string | null }, customerId: string | null): boolean {
  if (!link.leadScope) return false;
  return link.leadScope === ALL_CLIENTS_LEADS || link.leadScope === customerId;
}

type LeadScopeLink = { leadScope: string | null; leadScopeSetAt: Date | null; createdAt: Date };
interface PushableLead {
  customerId: string | null;
  createdAt: Date;
  crmSyncedAt: Date | null;
  /** Set on a lead that the catch-up found late. */
  catchUpAt: Date | null;
}

/** From when on leads go by themselves: once PodoCRM is linked and someone chose whose it gets. */
function autoPushSince(link: { leadScopeSetAt: Date; createdAt: Date }): Date {
  return link.leadScopeSetAt > link.createdAt ? link.leadScopeSetAt : link.createdAt;
}

/**
 * Older leads were never meant to go out by themselves: only "Send to CRM" sends those. A lead
 * this PodoCRM company already has keeps getting its changes; one sent before this pairing may
 * have gone to another company, so it stays here.
 */
function goesByItself(link: LeadScopeLink, lead: PushableLead): boolean {
  if (!link.leadScopeSetAt || !scopeTakesLead(link, lead.customerId)) return false;
  if (lead.crmSyncedAt) return lead.crmSyncedAt >= link.createdAt;
  if (lead.catchUpAt) return false;
  return lead.createdAt >= autoPushSince({ ...link, leadScopeSetAt: link.leadScopeSetAt });
}

/**
 * Push a scored Social lead into PodoCRM using the org's existing WhatsApp sync link
 * (same sync_secret / base URL). Endpoint: POST /sync/leads on the CRM API.
 */
export const podoCrmLeadSyncService = {
  /** True when this lead may go to PodoCRM without anyone pressing "Send to CRM". */
  async mayAutoPush(organizationId: string, lead: PushableLead): Promise<boolean> {
    const row = await podoCrmWhatsAppSyncRepository.findByOrganization(organizationId);
    return Boolean(row && goesByItself(row, lead));
  },

  async pushLead(input: PodoCrmLeadPushInput): Promise<PodoCrmLeadPushResult> {
    const row = await podoCrmWhatsAppSyncRepository.findByOrganization(input.organizationId);
    if (!row) {
      throw new HttpError(400, 'Link PodoCRM first (Channels → PodoCRM WhatsApp sync), then push leads.');
    }
    if (!scopeTakesLead(row, input.lead.customerId)) {
      throw new HttpError(
        409,
        row.leadScope
          ? "PodoCRM is set to get another client's leads, so this lead was not sent. An admin can change that in Connect accounts > Link PodoCRM."
          : 'First choose whose leads go to PodoCRM, in Connect accounts > Link PodoCRM.'
      );
    }

    const secret = decrypt(row.syncSecret);
    const workspaceId = input.organizationId.slice(0, 64);
    const lead = input.lead;

    const body: Record<string, unknown> = {
      event_id: randomUUID(),
      workspace_id: workspaceId,
      company_id: row.podocrmCompanyId,
      lead: {
        social_lead_id: lead.id,
        source: lead.source,
        external_id: lead.externalId,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        stage: lead.stage,
        score: lead.score,
        score_reasons: lead.scoreReasons,
        customer_id: lead.customerId,
        payload: lead.payload,
        created_at: lead.createdAt.toISOString(),
      },
    };

    let response: Response;
    try {
      response = await signedPost(row.podocrmBaseUrl, '/sync/leads', secret, body);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not reach PodoCRM';
      throw new HttpError(502, `PodoCRM lead push failed: ${message}`);
    }

    const payload = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      data?: { lead_id?: string; id?: string; crm_lead_id?: string; lead_state?: string };
      error?: string;
      message?: string;
    };

    if (!response.ok || payload.success === false) {
      const detail =
        payload.message || payload.error || `Lead push failed (HTTP ${response.status})`;
      console.error(`[podocrm-leads] push failed status=${response.status} detail=${detail}`);
      throw new HttpError(response.status >= 400 && response.status < 500 ? response.status : 502, String(detail));
    }

    const crmExternalId =
      payload.data?.crm_lead_id ?? payload.data?.lead_id ?? payload.data?.id ?? null;

    console.info(
      `[podocrm-leads] push ok status=${response.status} lead=${lead.id} crm=${crmExternalId ?? 'n/a'}`
    );

    return {
      ok: true,
      crmExternalId,
      crmNote: CRM_NOTES[payload.data?.lead_state ?? ''] ?? null,
    };
  },

  /**
   * An automatic push. The lead is claimed first, so two of them never send it at the same time,
   * and given back when the push fails. False when it was sent already or is being sent now.
   */
  async pushOnce(lead: SocialLead, scoreReasons: string[]): Promise<boolean> {
    const now = new Date();
    const claimed = await prisma.socialLead.updateMany({
      where: {
        id: lead.id,
        crmSyncedAt: null,
        catchUpAt: null,
        OR: [
          { crmPushingAt: null },
          { crmPushingAt: { lt: new Date(now.getTime() - PUSH_STUCK_AFTER_MS) } },
        ],
      },
      data: { crmPushingAt: now },
    });
    if (claimed.count === 0) return false;
    let pushed: PodoCrmLeadPushResult;
    try {
      pushed = await this.pushLead({
        organizationId: lead.organizationId,
        lead: { ...lead, scoreReasons },
      });
    } catch (error) {
      await prisma.socialLead.updateMany({
        where: { id: lead.id, crmPushingAt: now },
        data: { crmPushingAt: null },
      });
      throw error;
    }
    await prisma.socialLead.update({
      where: { id: lead.id },
      data: {
        crmSyncedAt: new Date(),
        crmPushingAt: null,
        ...(pushed.crmExternalId ? { crmExternalId: pushed.crmExternalId } : {}),
      },
    });
    return true;
  },

  /**
   * Worker job: push again new ad leads whose automatic push failed (crmSyncedAt still empty).
   * Bounded by the lead's age, see leadPushRetryRanges. Never throws.
   */
  async retryFailedPushes(): Promise<{ pushed: number }> {
    let pushed = 0;
    try {
      const links = (await podoCrmWhatsAppSyncRepository.listAll()).flatMap((link) =>
        link.leadScope && link.leadScopeSetAt
          ? [
              {
                ...link,
                leadScope: link.leadScope,
                since: autoPushSince({ ...link, leadScopeSetAt: link.leadScopeSetAt }),
              },
            ]
          : []
      );
      if (links.length === 0) return { pushed };

      const leads = await prisma.socialLead.findMany({
        where: {
          source: { in: AUTO_PUSHED_SOURCES },
          crmSyncedAt: null,
          // Found by the catch-up: these only go to the CRM when someone presses Send to CRM.
          catchUpAt: null,
          AND: [
            { OR: leadPushRetryRanges().map((range) => ({ createdAt: range })) },
            {
              // Leads from before the CRM was linked, or before someone chose whose leads it gets,
              // were never meant to go out by themselves.
              OR: links.map((link) => ({
                organizationId: link.organizationId,
                createdAt: { gte: link.since },
                ...(link.leadScope === ALL_CLIENTS_LEADS ? {} : { customerId: link.leadScope }),
              })),
            },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: RETRY_BATCH,
      });
      for (const lead of leads) {
        try {
          if (await this.pushOnce(lead, parseScoreReasons(lead.scoreReasons))) pushed += 1;
        } catch (error) {
          const reason = error instanceof Error ? error.message : 'unknown';
          console.error(`[podocrm-leads] retry failed lead=${lead.id}: ${reason}`);
        }
      }
    } catch (error) {
      console.error('[podocrm-leads] retry run failed', error);
    }
    return { pushed };
  },
};
