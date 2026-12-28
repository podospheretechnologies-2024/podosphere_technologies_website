import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import type { PortalSession } from '../approvals/approval.service';
import { LEAD_STAGES, type LeadStage } from '../inbox/inbox.schema';
import { computeLeadScore, scoreReasonsToJson } from '../inbox/lead-score';
import { leadSourceLabel } from '../../lib/lead-source';
import { leadFormService } from '../leads/lead-form.service';
import { toWaId } from '../whatsapp/wa-id';
import type { PortalLeadsQuery } from './portal-leads.schema';

const PAGE_SIZE = 50;

export type PortalLeadRow = {
  id: string;
  /** In words, e.g. "WhatsApp ad". */
  source: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  /** The number with country code, digits only: for a call or a WhatsApp chat. */
  dial: string | null;
  stage: string;
  /** Lead form it came from; only in the list. */
  formName?: string | null;
  createdAt: string;
};

export type PortalLeadsPage = {
  /** All leads that match the search, not only those on this page or in the chosen stage. */
  totals: { all: number; byStage: Record<string, number> };
  leads: PortalLeadRow[];
  /** Pass it as `after` for the next page; null on the last one. */
  next: string | null;
};

const leadSelect = {
  id: true,
  source: true,
  name: true,
  email: true,
  phone: true,
  waId: true,
  stage: true,
  createdAt: true,
} satisfies Prisma.SocialLeadSelect;

function mapLead(row: Prisma.SocialLeadGetPayload<{ select: typeof leadSelect }>): PortalLeadRow {
  return {
    id: row.id,
    source: leadSourceLabel(row.source),
    name: row.name,
    email: row.email,
    phone: row.phone,
    dial: row.waId ?? toWaId(row.phone),
    stage: row.stage,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Name, email or phone. A number is found however it was typed: "+91 98765 43210", "098765...". */
function searchWhere(search: string): Prisma.SocialLeadWhereInput {
  const digits = search.replace(/\D/g, '').replace(/^0+/, '');
  const isNumber = digits.length >= 4 && /^[\d\s()+.-]+$/.test(search);
  return {
    OR: [
      { name: { contains: search } },
      { email: { contains: search } },
      { phone: { contains: search } },
      ...(isNumber ? [{ phone: { contains: digits } }, { waId: { contains: digits } }] : []),
    ],
  };
}

/**
 * Client-portal Leads: session org + customer only.
 * No payload JSON, CRM ids, assignee, or score.
 */
export const portalLeadsService = {
  async list(
    session: Pick<PortalSession, 'organizationId' | 'customerId'>,
    { stage, search, after }: PortalLeadsQuery = {}
  ): Promise<PortalLeadsPage> {
    const where: Prisma.SocialLeadWhereInput = {
      organizationId: session.organizationId,
      customerId: session.customerId,
      ...(search ? { AND: [searchWhere(search)] } : {}),
    };
    // Not a row number: new leads come in, and a changed stage leaves the filter, while they read.
    const [at, id] = after?.split('_') ?? [];
    const beyond: Prisma.SocialLeadWhereInput =
      at && id
        ? { OR: [{ createdAt: { lt: new Date(at) } }, { createdAt: new Date(at), id: { lt: id } }] }
        : {};

    const [stages, found] = await Promise.all([
      prisma.socialLead.groupBy({ by: ['stage'], where, _count: { _all: true } }),
      prisma.socialLead.findMany({
        where: { ...where, ...(stage ? { stage } : {}), ...beyond },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: PAGE_SIZE + 1,
        select: { ...leadSelect, formId: true },
      }),
    ]);
    const rows = found.slice(0, PAGE_SIZE);
    const last = found.length > PAGE_SIZE ? rows.at(-1) : undefined;
    const formNames = await leadFormService.namesByFormId(
      session.organizationId,
      rows.flatMap((row) => row.formId ?? [])
    );

    return {
      totals: {
        all: stages.reduce((sum, row) => sum + row._count._all, 0),
        byStage: Object.fromEntries(stages.map((row) => [row.stage, row._count._all])),
      },
      leads: rows.map((row) => ({
        ...mapLead(row),
        formName: formNames.get(row.formId ?? '') ?? null,
      })),
      next: last ? `${last.createdAt.toISOString()}_${last.id}` : null,
    };
  },

  /**
   * Change pipeline stage for one of this client's leads. Session org + customer only —
   * client A can never mutate client B's leads.
   */
  async updateStage(
    session: PortalSession,
    leadId: string,
    stage: LeadStage
  ): Promise<PortalLeadRow> {
    if (!(LEAD_STAGES as readonly string[]).includes(stage)) {
      throw new HttpError(400, 'Invalid lead stage');
    }

    const existing = await prisma.socialLead.findFirst({
      where: {
        id: leadId,
        organizationId: session.organizationId,
        customerId: session.customerId,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        payload: true,
        stage: true,
      },
    });
    if (!existing) throw new HttpError(404, 'Lead not found');

    const { score, reasons } = computeLeadScore({
      stage,
      name: existing.name,
      email: existing.email,
      phone: existing.phone,
      payload: existing.payload,
    });

    const updated = await prisma.socialLead.update({
      where: { id: existing.id },
      data: {
        stage,
        score,
        scoreReasons: scoreReasonsToJson(reasons),
        scoredAt: new Date(),
      },
      select: leadSelect,
    });

    await logAudit({
      action: 'portal.lead_stage',
      targetType: 'social_lead',
      targetId: updated.id,
      metadata: {
        customerId: session.customerId,
        approverId: session.approverId,
        from: existing.stage,
        to: stage,
      },
    });

    return mapLead(updated);
  },
};
