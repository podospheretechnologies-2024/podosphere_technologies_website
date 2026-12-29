import 'server-only';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { Prisma } from '@/generated/prisma/client';
import { getServerEnv } from '@/shared/lib/env';
import { DEFAULT_ORG_TIMEZONE, todayIn, zonedDayRange } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import {
  organizationScope,
  scopeWhere,
  type ClientScope,
  type ScopeWhere,
} from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { sendEmail, type SendEmailResult } from '@/shared/server/mailer';
import { resolveOrgBranding } from '@/shared/server/org-branding';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { legal } from '@/modules/marketing/config/legal';
import { planOrDefault } from '../../config/plans';
import { isPortalAdSpendVisible, parsePortalTabsConfig } from '../../config/portal-tabs';
import { formatMoneyParts, moneyParts } from '../../lib/money-parts';
import { aiSettingsService } from '../ai/ai-settings.service';
import { brandKitService } from '../ai/brand-kit.service';
import { askClaude } from '../ai/claude.client';
import { planService } from '../billing/plan.service';
import { getStorage } from '../storage/storage.factory';
import {
  emailColour,
  emailLogoUrl,
  renderReportEmail,
  type ReportEmailBrand,
} from './report-email';
import { adsCoverage, allSince, isRunningAccount } from '../ads/ads-coverage';
import type { PreviousMonth } from './report-pdf';
import { getReportQueue, REPORT_JOB, type MonthlyReportJobData } from './report.queue';

const ReportFormat = z.object({
  title: z.string(),
  body: z.string(),
});

const NarrativeFormat = z.object({
  wins: z.string(),
  losses: z.string(),
  nextSteps: z.string(),
});

function formatNarrative(parts: z.infer<typeof NarrativeFormat>): string {
  return [
    `Wins\n${parts.wins.trim()}`,
    `Losses\n${parts.losses.trim()}`,
    `Next steps\n${parts.nextSteps.trim()}`,
  ].join('\n\n');
}

/** A report still goes out without AI text, so a broken key counts as "not set up". */
async function isAiReady(scope: ClientScope): Promise<boolean> {
  try {
    return await aiSettingsService.isTextConfigured(scope);
  } catch (error) {
    console.error('[reports] AI settings could not be read', error);
    return false;
  }
}

/** Soft-fail: returns null when no AI provider is set up for this client or the call fails. */
async function writeNarrative(scope: ClientScope, facts: string): Promise<string | null> {
  if (!(await isAiReady(scope))) return null;
  try {
    const written = await askClaude({
      scope,
      feature: 'client-report-narrative',
      schema: NarrativeFormat,
      task: [
        'Write a short client-facing monthly narrative from the metrics in the input.',
        'Return wins (what went well), losses (gaps or weak spots), and nextSteps (concrete actions for next month).',
        'Use only the numbers and facts provided. Do not invent metrics, clients, or results.',
        'Keep each section to 2–4 short sentences in plain prose.',
      ].join('\n'),
      input: facts,
      effort: 'low',
    });
    return formatNarrative(written);
  } catch (error) {
    console.error('[reports] narrative generation failed', error);
    return null;
  }
}

/** The month before the current one in `timeZone`, saved with UTC edges (see `periodInstants`). */
function previousCalendarMonth(timeZone: string): { periodStart: Date; periodEnd: Date } {
  const [year, month] = todayIn(timeZone).split('-').map(Number);
  return {
    periodStart: new Date(Date.UTC(year, month - 2, 1)),
    periodEnd: new Date(Date.UTC(year, month - 1, 0, 23, 59, 59, 999)),
  };
}

/** 'YYYY-MM' -> that calendar month in UTC; null when malformed or in the future. */
function calendarMonth(month: string): { periodStart: Date; periodEnd: Date } | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  const periodStart = new Date(Date.UTC(year, index, 1));
  if (periodStart.getTime() > Date.now()) return null;
  return { periodStart, periodEnd: new Date(Date.UTC(year, index + 1, 0, 23, 59, 59, 999)) };
}

function periodLabel(start: Date, end: Date): string {
  const opts: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric', timeZone: 'UTC' };
  const startLabel = start.toLocaleDateString('en-IN', opts);
  const endLabel = end.toLocaleDateString('en-IN', opts);
  return startLabel === endLabel ? startLabel : `${startLabel} – ${endLabel}`;
}

function toNumber(value: unknown): number {
  if (value == null) return 0;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number') return value;
  return Number(value);
}

function bufferToReadableStream(buffer: Buffer): ReadableStream<Uint8Array> {
  return Readable.toWeb(Readable.from(buffer)) as ReadableStream<Uint8Array>;
}

/** Addresses of the client's enabled approvers. */
async function approverEmails(organizationId: string, customerId: string): Promise<string[]> {
  const approvers = await prisma.clientApprover.findMany({
    where: { organizationId, customerId, disabledAt: null },
    select: { email: true },
  });
  return [...new Set(approvers.map((row) => row.email.trim()).filter(Boolean))];
}

/** The client's own logo and colour from its brand kit, with the agency's colour as fallback. */
async function reportEmailBrand(
  organizationId: string,
  customerId: string,
  clientName: string
): Promise<ReportEmailBrand> {
  try {
    const [kit, org] = await Promise.all([
      brandKitService.get({ organizationId, customerIds: [customerId] }),
      resolveOrgBranding({ organizationId }),
    ]);
    return {
      name: kit.brand_name.trim() || clientName,
      logoUrl: emailLogoUrl(kit.logo_url, getServerEnv().APP_URL),
      colour: emailColour(kit.primary_colour, org?.primaryColor),
      agencyName: org?.name ?? legal.company,
    };
  } catch (error) {
    // A missing logo must not hold back the report itself.
    console.error(`[reports] brand of customer ${customerId} could not be read`, error);
    return {
      name: clientName,
      logoUrl: null,
      colour: emailColour(),
      agencyName: legal.company,
    };
  }
}

async function emailReportToApprovers(opts: {
  organizationId: string;
  customerId: string;
  recipients: string[];
  clientName: string;
  title: string;
  periodLabel: string;
  pdfUrl: string;
  narrative: string | null;
}): Promise<SendEmailResult> {
  const html = renderReportEmail({
    brand: await reportEmailBrand(opts.organizationId, opts.customerId, opts.clientName),
    title: opts.title,
    periodLabel: opts.periodLabel,
    // Stored as a path on this server; an email needs the full address.
    pdfUrl: new URL(opts.pdfUrl, getServerEnv().APP_URL).toString(),
    narrative: opts.narrative,
  });

  const result = await sendEmail({
    to: opts.recipients,
    subject: `${opts.title} — ${opts.periodLabel}`,
    html,
  });

  if (result.ok) {
    console.log(
      `[reports] emailed report ${opts.customerId} to ${opts.recipients.length} approver(s) (id=${result.id})`
    );
  } else if ('skipped' in result) {
    console.log(`[reports] email skipped for customer ${opts.customerId}: ${result.reason}`);
  } else {
    console.error(`[reports] email failed for customer ${opts.customerId}: ${result.error}`);
  }

  return result;
}

type ReportPeriod = { periodStart: Date; periodEnd: Date };

/**
 * A report is saved with the UTC edges of its month, which fit DATE columns. For anything with a
 * clock time (leads, posts, chats) the month runs from midnight to midnight in the workspace's zone.
 */
function periodInstants({ periodStart, periodEnd }: ReportPeriod, timeZone: string) {
  const day = (date: Date) => date.toISOString().slice(0, 10);
  return zonedDayRange(day(periodStart), day(periodEnd), timeZone);
}

function countLeads(where: ScopeWhere, period: ReportPeriod, timeZone: string): Promise<number> {
  return prisma.socialLead.count({
    where: { ...where, createdAt: periodInstants(period, timeZone) },
  });
}

/** Campaign-level ad totals for the period; zeros when the client has no ad account. */
async function adTotals(
  accounts: { id: string; currency: string }[],
  { periodStart, periodEnd }: ReportPeriod
) {
  const rows =
    accounts.length === 0
      ? []
      : await prisma.adInsightDaily.groupBy({
          by: ['adAccountId'],
          where: {
            adAccountId: { in: accounts.map((account) => account.id) },
            level: 'campaign',
            date: { gte: periodStart, lte: periodEnd },
          },
          _sum: { spend: true, impressions: true, clicks: true, leads: true },
        });
  const total = (key: 'impressions' | 'clicks' | 'leads') =>
    rows.reduce((sum, row) => sum + toNumber(row._sum[key]), 0);
  return {
    hasRows: rows.length > 0,
    spend: moneyParts(
      accounts.map(({ id, currency }) => ({
        currency,
        amount: toNumber(rows.find((row) => row.adAccountId === id)?._sum.spend),
      }))
    ),
    impressions: total('impressions'),
    clicks: total('clicks'),
    leads: total('leads'),
  };
}

/** A report is for the client, so it follows the client's own "ad spend" switch. */
function showsAdSpend(customer: { portalTabs: unknown } | null): boolean {
  return isPortalAdSpendVisible({ portalTabs: parsePortalTabsConfig(customer?.portalTabs) });
}

/**
 * The month before `period`. While `period` is still running only the same days are taken, so a
 * month of ten days is never held against a full one.
 */
export function monthBefore({ periodStart, periodEnd }: ReportPeriod, today: string): ReportPeriod {
  const year = periodStart.getUTCFullYear();
  const month = periodStart.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const running = periodEnd.toISOString().slice(0, 10) >= today;
  const day = running ? Math.min(Number(today.slice(8)), lastDay) : lastDay;
  return {
    periodStart: new Date(Date.UTC(year, month - 1, 1)),
    periodEnd: new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999)),
  };
}

/** "November 2026", or "1 to 27 November 2026" for a part of the month. */
function daysLabel({ periodStart, periodEnd }: ReportPeriod): string {
  const label = periodLabel(periodStart, periodEnd);
  const next = new Date(periodEnd.getTime() + 1);
  return next.getUTCDate() === 1 ? label : `1 to ${periodEnd.getUTCDate()} ${label}`;
}

/** The first one that was saved is used; Instagram and Facebook name them differently. */
const REACH_METRICS = ['reach', 'page_impressions_unique'];
const IMPRESSION_METRICS = ['impressions', 'page_impressions', 'views'];

/** Everything the report counts for one month; the metric names and `hasAds` say whether anything was saved for it. */
async function monthMetrics({
  where,
  integrationIds,
  adAccounts,
  period,
  timeZone,
  showSpend,
}: {
  where: ScopeWhere;
  integrationIds: string[];
  adAccounts: { id: string; currency: string }[];
  period: ReportPeriod;
  timeZone: string;
  /** False: the client may not see what the ads cost, so it is not in the report at all. */
  showSpend: boolean;
}) {
  const instants = periodInstants(period, timeZone);
  const [publishedPosts, leads, inboxThreads, insightRows, ads] = await Promise.all([
    // A post on two channels is two rows with the same group, and one post for the client.
    prisma.socialPost.findMany({
      where: {
        ...where,
        state: 'PUBLISHED',
        parentPostId: null,
        deletedAt: null,
        publishDate: instants,
      },
      distinct: ['group'],
      select: { group: true },
    }),
    countLeads(where, period, timeZone),
    prisma.socialInboxThread.count({
      where: { ...where, lastMessageAt: instants },
    }),
    integrationIds.length === 0
      ? Promise.resolve([])
      : prisma.socialInsightDaily.groupBy({
          by: ['metric'],
          where: {
            integrationId: { in: integrationIds },
            date: { gte: period.periodStart, lte: period.periodEnd },
          },
          _sum: { value: true },
        }),
    adTotals(adAccounts, period),
  ]);

  const insightMap = new Map(
    insightRows.map((row) => [row.metric.toLowerCase(), toNumber(row._sum.value)])
  );
  const saved = (names: string[]) => names.find((name) => insightMap.has(name));
  const reachMetric = saved(REACH_METRICS);
  const impressionsMetric = saved(IMPRESSION_METRICS);
  const valueOf = (name: string | undefined) => (name ? (insightMap.get(name) ?? 0) : 0);
  return {
    metrics: {
      publishedPosts: publishedPosts.length,
      leads,
      inboxThreads,
      socialReach: valueOf(reachMetric),
      socialImpressions: valueOf(impressionsMetric),
      adSpend: showSpend ? ads.spend : null,
      adImpressions: ads.impressions,
      adClicks: ads.clicks,
      adLeads: ads.leads,
    },
    reachMetric,
    impressionsMetric,
    hasAds: ads.hasRows,
  };
}

/** Which numbers were saved for all of both months, so that one can be held against the other. */
export interface Comparable {
  /** Posts and leads: the client was already here on the first day. */
  own: boolean;
  ads: boolean;
  /** Names of the daily metrics that every channel has for nearly every day. */
  social: Set<string>;
}

/** Channels are read once a day and never for days that are over: a few may be missing. */
const DAYS_MAY_MISS = 2;
const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/** A metric counts when each channel that has it at all has it for nearly all days of both months. */
export function fullMetrics(
  months: { days: number; rows: { integrationId: string; metric: string; days: number }[] }[]
): Set<string> {
  const pairs = new Set(
    months.flatMap(({ rows }) => rows.map((row) => `${row.metric}|${row.integrationId}`))
  );
  const names = new Set([...pairs].map((pair) => pair.split('|')[0]));
  const isFull = (pair: string) =>
    months.every(({ days, rows }) => {
      const row = rows.find((one) => `${one.metric}|${one.integrationId}` === pair);
      return (row?.days ?? 0) >= Math.max(1, days - DAYS_MAY_MISS);
    });
  return new Set(
    [...names].filter((name) =>
      [...pairs].every((pair) => !pair.startsWith(`${name}|`) || isFull(pair))
    )
  );
}

async function comparable(
  client: Date,
  integrationIds: string[],
  adAccounts: { id: string; status: number; timezoneName: string }[],
  { period, before }: { period: ReportPeriod; before: ReportPeriod },
  timeZone: string
): Promise<Comparable> {
  const today = todayIn(timeZone);
  const last = dayOf(period.periodEnd) < today ? dayOf(period.periodEnd) : today;
  const daysIn = (from: Date, to: string) =>
    Math.round((Date.parse(to) - Date.parse(dayOf(from))) / 86400000) + 1;
  const savedDays = async (month: ReportPeriod, to: string) => ({
    days: daysIn(month.periodStart, to),
    rows: (integrationIds.length === 0
      ? []
      : await prisma.socialInsightDaily.groupBy({
          by: ['integrationId', 'metric'],
          where: {
            integrationId: { in: integrationIds },
            metric: { in: [...REACH_METRICS, ...IMPRESSION_METRICS] },
            date: { gte: month.periodStart, lte: month.periodEnd },
          },
          _count: { date: true },
        })
    ).map((row) => ({
      integrationId: row.integrationId,
      metric: row.metric.toLowerCase(),
      days: row._count.date,
    })),
  });
  const [coverage, spent, ...months] = await Promise.all([
    adsCoverage(adAccounts),
    prisma.adInsightDaily.groupBy({
      by: ['adAccountId'],
      where: {
        adAccountId: { in: adAccounts.map(({ id }) => id) },
        level: 'campaign',
        date: { gte: before.periodStart, lte: period.periodEnd },
      },
    }),
    savedDays(period, last),
    savedDays(before, dayOf(before.periodEnd)),
  ]);
  const first = dayOf(before.periodStart);
  // An account that Meta closed and that spent nothing has nothing that could be missing.
  const inUse = adAccounts.filter(
    (account) => isRunningAccount(account) || spent.some((row) => row.adAccountId === account.id)
  );
  const since = allSince(inUse.flatMap(({ id }) => coverage.get(id) ?? []));
  const readToTheEnd = inUse.every(({ id, timezoneName }) => {
    const end = zonedDayRange(last, last, timezoneName || timeZone).lt.getTime();
    // While the month is running its numbers may be a few hours old.
    const needed = last === today ? Date.now() - 24 * 60 * 60 * 1000 : end;
    return (coverage.get(id)?.readAt?.getTime() ?? 0) >= needed;
  });
  return {
    own: todayIn(timeZone, client) <= first,
    ads: since !== null && since <= first && readToTheEnd,
    social: fullMetrics(months),
  };
}

/**
 * The month before for the comparison. Null when nothing at all can be compared, and null for a
 * number that was not saved for all of both months: a hole must not read as a fall or a rise.
 */
export function previousMetrics(
  { metrics, reachMetric, impressionsMetric, hasAds }: Awaited<ReturnType<typeof monthMetrics>>,
  label: string,
  full: Comparable
): PreviousMonth | null {
  const reach = reachMetric !== undefined && full.social.has(reachMetric);
  const impressions = impressionsMetric !== undefined && full.social.has(impressionsMetric);
  const ads = hasAds && full.ads;
  const client = full.own;
  const hasOwn = client && (metrics.publishedPosts > 0 || metrics.leads > 0);
  if (!hasOwn && !reach && !impressions && !ads) return null;
  return {
    label,
    publishedPosts: client ? metrics.publishedPosts : null,
    leads: client ? metrics.leads : null,
    // A thread counts in the month of its last message, so older months always look too small.
    inboxThreads: null,
    socialReach: reach ? metrics.socialReach : null,
    socialImpressions: impressions ? metrics.socialImpressions : null,
    adSpend: ads ? metrics.adSpend : null,
    adImpressions: ads ? metrics.adImpressions : null,
    adClicks: ads ? metrics.adClicks : null,
    adLeads: ads ? metrics.adLeads : null,
  };
}

function previousFacts(previous: PreviousMonth): string {
  return [
    previous.publishedPosts === null ? null : `published posts ${previous.publishedPosts}`,
    previous.leads === null ? null : `leads ${previous.leads}`,
    previous.socialReach === null ? null : `social reach ${previous.socialReach}`,
    previous.socialImpressions === null ? null : `social impressions ${previous.socialImpressions}`,
    previous.adSpend === null
      ? null
      : `ad spend ${formatMoneyParts(previous.adSpend).replaceAll('₹', 'Rs ')}`,
    previous.adClicks === null ? null : `ad clicks ${previous.adClicks}`,
    previous.adLeads === null ? null : `ad leads ${previous.adLeads}`,
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * WhatsApp copy of a sent report (per-client switch + phone + agency report template).
 * The template states leads and spend, so they are counted again for the report's own month; if
 * that fails nothing goes out, because the template would otherwise say zero. Never throws.
 * Returns the number it went to, or null.
 */
async function whatsAppReport(
  report: ReportPeriod & {
    organizationId: string;
    customerId: string;
    clientName: string;
    title: string;
    pdfUrl: string;
  }
): Promise<string | null> {
  const { organizationId, customerId, periodStart, periodEnd } = report;
  try {
    const { agencyWhatsAppService } = await import('../whatsapp/agency-whatsapp.service');
    if (!(await agencyWhatsAppService.monthlyReportTarget(organizationId, customerId))) return null;

    const where = scopeWhere({ organizationId, customerIds: [customerId] });
    const [customer, formLeads, adAccounts] = await Promise.all([
      prisma.socialCustomer.findFirst({
        where: { id: customerId, organizationId },
        select: { portalTabs: true },
      }),
      countLeads(where, report, await orgTimeZone(organizationId)),
      prisma.adAccount.findMany({
        where: { ...where, isAgencyAccount: false },
        select: { id: true, currency: true },
      }),
    ]);
    const ads = await adTotals(adAccounts, report);
    const spend = showsAdSpend(customer) ? ads.spend : null;
    const leads = formLeads || ads.leads;
    return await agencyWhatsAppService.sendMonthlyReport({
      organizationId,
      customerId,
      clientName: report.clientName,
      title: report.title,
      periodLabel: periodLabel(periodStart, periodEnd),
      pdfUrl: report.pdfUrl,
      leads,
      spend,
      costPerLead:
        leads > 0 && spend?.length === 1
          ? [{ currency: spend[0].currency, amount: spend[0].amount / leads }]
          : [],
    });
  } catch (error) {
    console.error(`[reports] WhatsApp copy failed for customer ${customerId}`, error);
    return null;
  }
}

/** One finished client report inside the scope; 404 when it belongs to anyone else. */
async function findSendable(scope: ClientScope, reportId: string) {
  const row = await prisma.socialClientReport.findFirst({
    where: { ...scopeWhere(scope), id: reportId },
    include: { customer: { select: { name: true, deletedAt: true } } },
  });
  if (!row) throw new HttpError(404, 'Report not found');
  if (row.sentAt) throw new HttpError(409, 'This report was already sent');
  const { customerId, customer, pdfUrl } = row;
  if (!pdfUrl) throw new HttpError(400, 'This report has no PDF yet');
  if (!customerId || !customer || customer.deletedAt) {
    throw new HttpError(400, 'This report does not belong to an active client');
  }
  return { ...row, customerId, pdfUrl, clientName: customer.name };
}

async function resolveCustomerIds(scope: ClientScope): Promise<string[]> {
  if (scope.customerIds === 'unassigned') return [];
  if (scope.customerIds !== 'all') {
    return scope.customerIds;
  }
  const rows = await prisma.socialCustomer.findMany({
    where: { organizationId: scope.organizationId, deletedAt: null },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

export const reportService = {
  async list(
    scope: ClientScope,
    filters: { customerId?: string | null; month?: string | null } = {}
  ) {
    const period = filters.month ? calendarMonth(filters.month) : null;
    const rows = await prisma.socialClientReport.findMany({
      where: {
        ...scopeWhere(scope),
        // The filter narrows the scope, it never replaces it.
        ...(filters.customerId ? { AND: [{ customerId: filters.customerId }] } : {}),
        ...(period ? { periodStart: { gte: period.periodStart, lte: period.periodEnd } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 24,
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      periodStart: row.periodStart.toISOString(),
      periodEnd: row.periodEnd.toISOString(),
      body: row.body,
      narrative: row.narrative,
      pdfUrl: row.pdfUrl,
      customerId: row.customerId,
      createdAt: row.createdAt.toISOString(),
      sentAt: row.sentAt?.toISOString() ?? null,
      /** False on older reports that the client can see but that nobody sent by hand. */
      emailed: row.sentTo != null,
    }));
  },

  /** Who a waiting report would go to, for the confirm step. Sends nothing. */
  async recipients(scope: ClientScope, reportId: string) {
    const report = await findSendable(scope, reportId);
    const { agencyWhatsAppService } = await import('../whatsapp/agency-whatsapp.service');
    const [emails, whatsapp] = await Promise.all([
      approverEmails(report.organizationId, report.customerId),
      agencyWhatsAppService.monthlyReportTarget(report.organizationId, report.customerId),
    ]);
    return {
      clientName: report.clientName,
      periodLabel: periodLabel(report.periodStart, report.periodEnd),
      emails,
      whatsapp: whatsapp?.to ?? null,
    };
  },

  /**
   * The only way a report reaches a client: someone at the agency pressed send. The row is claimed
   * before the email goes out, so a second press gets 409, and released again if the email fails.
   */
  async send(scope: ClientScope, reportId: string, userId: string) {
    await planService.assertFeature(scope.organizationId, 'reports');
    const report = await findSendable(scope, reportId);
    const { organizationId, customerId } = report;
    const recipients = await approverEmails(organizationId, customerId);
    if (recipients.length === 0) {
      throw new HttpError(
        400,
        `${report.clientName} has no approver email. Add an approver for this client first; nothing was sent.`
      );
    }

    const sentAt = new Date();
    const claim = await prisma.socialClientReport.updateMany({
      where: { id: report.id, organizationId, sentAt: null },
      data: { sentAt, sentById: userId, sentTo: recipients },
    });
    if (claim.count !== 1) throw new HttpError(409, 'This report was already sent');

    let email: SendEmailResult;
    try {
      email = await emailReportToApprovers({
        organizationId,
        customerId,
        recipients,
        clientName: report.clientName,
        title: report.title,
        periodLabel: periodLabel(report.periodStart, report.periodEnd),
        pdfUrl: report.pdfUrl,
        narrative: report.narrative,
      });
    } catch (error) {
      email = { ok: false, error: error instanceof Error ? error.message : String(error) };
      console.error(`[reports] email failed for customer ${customerId}: ${email.error}`);
    }
    if (!email.ok) {
      await prisma.socialClientReport.updateMany({
        where: { id: report.id, organizationId, sentAt, sentById: userId },
        data: { sentAt: null, sentById: null, sentTo: Prisma.DbNull },
      });
      throw new HttpError(
        502,
        'skipped' in email
          ? 'Email is not set up on this server, so nothing was sent. The report is still ready to send.'
          : 'The email could not be sent. The report is still ready to send.'
      );
    }

    const whatsapp = await whatsAppReport({
      organizationId,
      customerId,
      clientName: report.clientName,
      title: report.title,
      periodStart: report.periodStart,
      periodEnd: report.periodEnd,
      pdfUrl: report.pdfUrl,
    });
    return { id: report.id, sentAt: sentAt.toISOString(), emails: recipients, whatsapp };
  },

  /**
   * Enqueues one monthly PDF job per client in the current scope (manual UI).
   * Sends nothing to the client — see `send`.
   */
  async enqueueMonthlyPdfs(
    scope: ClientScope,
    options: { customerId?: string; month?: string } = {}
  ) {
    await planService.assertFeature(scope.organizationId, 'reports');
    let customerIds = await resolveCustomerIds(scope);
    if (options.customerId) {
      if (!customerIds.includes(options.customerId)) throw new HttpError(404, 'Client not found');
      customerIds = [options.customerId];
    }
    if (customerIds.length === 0) {
      throw new HttpError(400, 'Select a client before generating a PDF report');
    }

    const chosen = options.month ? calendarMonth(options.month) : null;
    if (options.month && !chosen) throw new HttpError(400, 'Pick a past month as YYYY-MM');
    const { periodStart, periodEnd } =
      chosen ?? previousCalendarMonth(await orgTimeZone(scope.organizationId));
    const queue = getReportQueue();
    const jobs: Array<{ customerId: string; jobId: string | undefined }> = [];

    for (const customerId of customerIds) {
      const payload: MonthlyReportJobData = {
        organizationId: scope.organizationId,
        customerId,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
      };
      const job = await queue.add(REPORT_JOB.generateMonthly, payload);
      jobs.push({ customerId, jobId: job.id });
    }

    return {
      queued: jobs.length,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      jobs,
    };
  },

  /**
   * Cron entry: enqueue generateMonthly for every active client on an org that includes the
   * reports plan feature. The reports are only made: nothing is emailed or sent on WhatsApp to a
   * client until someone at the agency decides to send it.
   */
  async enqueueScheduledMonthlyDeliveries() {
    const { periodStart, periodEnd } = previousCalendarMonth(DEFAULT_ORG_TIMEZONE);
    const customers = await prisma.socialCustomer.findMany({
      where: {
        deletedAt: null,
        organization: { deletedAt: null, status: 'ACTIVE' },
        // Not again when someone already made it by hand after the month had ended.
        reports: { none: { periodStart, createdAt: { gt: periodEnd } } },
      },
      select: {
        id: true,
        organizationId: true,
        organization: { select: { plan: true } },
      },
    });

    const queue = getReportQueue();
    const jobs: Array<{ customerId: string; jobId: string | undefined }> = [];
    let skippedPlan = 0;

    for (const customer of customers) {
      if (!planOrDefault(customer.organization.plan).features.includes('reports')) {
        skippedPlan += 1;
        continue;
      }

      const payload: MonthlyReportJobData = {
        organizationId: customer.organizationId,
        customerId: customer.id,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
      };
      const job = await queue.add(REPORT_JOB.generateMonthly, payload, {
        jobId: `reports.monthly.${customer.id}.${periodStart.toISOString().slice(0, 7)}`,
      });
      jobs.push({ customerId: customer.id, jobId: job.id });
    }

    console.log(
      `[reports] scheduled monthly: queued=${jobs.length} skippedPlan=${skippedPlan} period=${periodStart.toISOString().slice(0, 7)}`
    );

    return {
      queued: jobs.length,
      skippedPlan,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      jobs,
    };
  },

  /** Kept for sync markdown fallback / manual calls; PDF path uses generateMonthlyPdf. */
  async generate(organizationId: string) {
    await planService.assertFeature(organizationId, 'reports');
    const periodEnd = new Date();
    const periodStart = new Date(periodEnd.getTime() - 30 * 24 * 60 * 60 * 1000);
    const [posts, leads, threads] = await Promise.all([
      prisma.socialPost.count({
        where: {
          organizationId,
          state: 'PUBLISHED',
          parentPostId: null,
          deletedAt: null,
          publishDate: { gte: periodStart, lte: periodEnd },
        },
      }),
      prisma.socialLead.count({ where: { organizationId, createdAt: { gte: periodStart } } }),
      prisma.socialInboxThread.count({
        where: { organizationId, lastMessageAt: { gte: periodStart } },
      }),
    ]);
    const facts = `Published posts: ${posts}\nLeads: ${leads}\nInbox threads touched: ${threads}\nPeriod: ${periodStart.toISOString()} to ${periodEnd.toISOString()}`;
    const scope = organizationScope(organizationId);

    let title = 'Monthly client report';
    let body = `# Monthly client report\n\n${facts}\n\nUse this as the agency summary until AI is configured.`;
    if (await isAiReady(scope)) {
      try {
        const written = await askClaude({
          scope,
          feature: 'client-report',
          schema: ReportFormat,
          task: 'Write a short monthly client report in plain markdown. Use only the numbers in the input. Do not invent metrics.',
          input: facts,
          effort: 'low',
        });
        title = written.title;
        body = written.body;
      } catch (error) {
        console.error('[reports] body generation failed', error);
      }
    }
    const narrative = await writeNarrative(scope, facts);

    const row = await prisma.socialClientReport.create({
      data: { organizationId, title, periodStart, periodEnd, body, narrative },
    });
    return {
      id: row.id,
      title: row.title,
      body: row.body,
      narrative: row.narrative,
      pdfUrl: row.pdfUrl,
      periodStart: row.periodStart.toISOString(),
      periodEnd: row.periodEnd.toISOString(),
    };
  },

  /**
   * Worker entry: aggregates MySQL only, renders PDF, stores via media storage, saves SocialClientReport.
   * Sends nothing: the report waits until someone presses send.
   */
  async generateMonthlyPdf(data: MonthlyReportJobData) {
    const { organizationId, customerId } = data;
    await planService.assertFeature(organizationId, 'reports');

    const timeZone = await orgTimeZone(organizationId);
    const period =
      data.periodStart && data.periodEnd
        ? { periodStart: new Date(data.periodStart), periodEnd: new Date(data.periodEnd) }
        : previousCalendarMonth(timeZone);
    const { periodStart, periodEnd } = period;
    const scope: ClientScope = { organizationId, customerIds: [customerId] };
    const where = scopeWhere(scope);

    const [customer, organization, integrations, adAccounts] = await Promise.all([
      prisma.socialCustomer.findFirst({
        where: { id: customerId, organizationId, deletedAt: null },
        select: { id: true, name: true, createdAt: true, portalTabs: true },
      }),
      prisma.organization.findUnique({
        where: { id: organizationId },
        select: { name: true },
      }),
      prisma.socialIntegration.findMany({
        where: { ...where, deletedAt: null },
        select: { id: true },
      }),
      prisma.adAccount.findMany({
        where: { ...where, isAgencyAccount: false },
        select: { id: true, currency: true, status: true, timezoneName: true },
      }),
    ]);

    if (!customer) {
      throw new Error(`Client ${customerId} not found in organization ${organizationId}`);
    }

    const integrationIds = integrations.map((row) => row.id);
    const metricsOf = (month: ReportPeriod) =>
      monthMetrics({
        where,
        integrationIds,
        adAccounts,
        period: month,
        timeZone,
        showSpend: showsAdSpend(customer),
      });
    const before = monthBefore(period, todayIn(timeZone));
    const [{ metrics }, earlier, full] = await Promise.all([
      metricsOf(period),
      metricsOf(before),
      comparable(customer.createdAt, integrationIds, adAccounts, { period, before }, timeZone),
    ]);
    const previous = previousMetrics(earlier, daysLabel(before), full);

    // "Rs": this text goes into the PDF, whose font has no rupee sign.
    const adSpendText =
      metrics.adSpend &&
      (formatMoneyParts(metrics.adSpend).replaceAll('₹', 'Rs ') || 'no ad account');
    const facts = [
      `Client: ${customer.name}`,
      `Period: ${periodStart.toISOString()} to ${periodEnd.toISOString()}`,
      `Published posts: ${metrics.publishedPosts}`,
      `Leads: ${metrics.leads}`,
      `Inbox threads: ${metrics.inboxThreads}`,
      `Social reach: ${metrics.socialReach}`,
      `Social impressions: ${metrics.socialImpressions}`,
      ...(adSpendText ? [`Ad spend: ${adSpendText}`] : []),
      `Ad impressions: ${metrics.adImpressions}`,
      `Ad clicks: ${metrics.adClicks}`,
      `Ad leads: ${metrics.adLeads}`,
      ...(previous ? [`The month before (${previous.label}): ${previousFacts(previous)}`] : []),
    ].join('\n');

    let title = `Monthly report — ${customer.name}`;
    let body = `Published posts: ${metrics.publishedPosts}. Leads: ${metrics.leads}. Inbox threads: ${metrics.inboxThreads}.${adSpendText ? ` Ad spend: ${adSpendText}.` : ''}`;
    if (await isAiReady(scope)) {
      try {
        const written = await askClaude({
          scope,
          feature: 'client-report',
          schema: ReportFormat,
          task: 'Write a short monthly client report in plain prose (no markdown headings). Use only the numbers in the input. Do not invent metrics.',
          input: facts,
          effort: 'low',
        });
        title = written.title;
        body = written.body;
      } catch (error) {
        console.error('[reports] body generation failed', error);
      }
    }
    const narrative = await writeNarrative(scope, facts);

    const { renderReportPdf } = await import('./report-pdf.process');
    const pdfBuffer = await renderReportPdf({
      clientName: customer.name,
      organizationName: organization?.name ?? 'Organization',
      title,
      periodLabel: periodLabel(periodStart, periodEnd),
      body,
      narrative,
      metrics,
      previous,
    });

    const storage = getStorage();
    const stored = await storage.save(bufferToReadableStream(pdfBuffer), {
      extension: 'pdf',
      mimeType: 'application/pdf',
    });

    const row = await prisma.socialClientReport.create({
      data: {
        organizationId,
        customerId,
        title,
        periodStart,
        periodEnd,
        body,
        narrative,
        pdfUrl: stored.url,
      },
    });

    return {
      id: row.id,
      title: row.title,
      narrative: row.narrative,
      pdfUrl: row.pdfUrl,
      periodStart: row.periodStart.toISOString(),
      periodEnd: row.periodEnd.toISOString(),
    };
  },
};
