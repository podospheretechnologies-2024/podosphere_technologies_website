import 'server-only';
import { todayIn, zonedDayRange } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { toLocal } from '@/shared/lib/zoned-time';
import { HttpError } from '@/shared/server/http-error';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import { Prisma, type SocialPeriodReport } from '@/generated/prisma/client';
import { PUBLISHED_POST_TYPE_VALUES } from '../../config/published-posts';
import { hasHold, isOnHold } from '../../config/hold';
import { isPortalAdSpendVisible, parsePortalTabsConfig } from '../../config/portal-tabs';
import { dayIn } from '../../lib/portal-calendar';
import type {
  PeriodReport,
  PeriodReportKind,
  PeriodReportSettings,
  PeriodReportsResponse,
  ReportFacts,
  ReportLines,
} from '../../types/period-report';
import type { StoreInsights } from '../../types/store-insights';
import { insightsSummary } from '../insights/insights.service';
import { linkFromRow, readClientSheet } from './content-sheet.service';
import { draftText, FORMAT_HINTS, isClosed, pickValue, STATUS_HINTS } from './content-sheet-rows';
import { dayToDate, daysBetween, shiftDay } from './growth-metrics';
import { workerScope, type GrowthClient } from './growth-scope';
import { overview } from './growth.service';
import { readSources, type ReportSources, type SourceName } from './period-report-sources';
import { contentStage } from './records.service';
import {
  buildPeriodReport,
  cutText,
  lastFinished,
  monthRanges,
  reportRange,
  shortCaption,
  type CampaignNumbers,
  type PeriodNumbers,
  type PlannedPost,
  type ReportInput,
} from './period-report';

/** How many reports of one kind the page lists. */
const LIST = 14;
/** Reports are made by themselves from this hour in the workspace's time zone. */
const AUTO_FROM_HOUR = 10;
/** A late source is waited for until this hour; after it the report is made without its numbers. */
const AUTO_WAIT_UNTIL_HOUR = 13;
/** A report of older days would read numbers that are no longer kept in full. */
const MAX_AGE_DAYS = 90;

type Overview = Awaited<ReturnType<typeof overview>>;

const NO_NUMBERS: PeriodNumbers = {
  sales: null,
  orders: null,
  sessions: null,
  spend: null,
  adPurchases: null,
  adRevenue: null,
  leads: null,
};

/** One period of the desk's own overview, without the numbers of a source that is not complete. */
export function numbersOf(data: Overview, sources: ReportSources, showSpend = true): PeriodNumbers {
  const t = data.totals;
  const covers = (name: SourceName) => sources.covers(name, data.range.from);
  const shop = covers('Shopify');
  const visits = data.store.connected ? shop && sources.storeVisits : covers('Google Analytics');
  const meta = data.hasMetaAds && covers('Meta ads');
  // With one of the two missing, the other alone would look like all of it.
  const allAds =
    data.hasAds &&
    (meta || !data.hasMetaAds) &&
    !(data.hasGoogleAds && (data.googleError || !sources.allGoogleAds));
  return {
    sales: shop ? t.sales : null,
    orders: shop ? t.orders : null,
    sessions: visits ? t.sessions : null,
    spend: allAds && showSpend ? t.spend : null,
    adPurchases: meta ? t.metaPurchases : null,
    adRevenue: meta ? t.metaRevenue : null,
    leads: allAds ? Math.round((t.metaLeads ?? 0) + (t.googleConversions ?? 0)) : null,
  };
}

function daysOf(data: Overview, sources: ReportSources) {
  return data.days.map((day) => {
    const has = (name: SourceName) => sources.covers(name, day.date);
    const visits = data.store.connected
      ? has('Shopify') && sources.storeVisits
      : has('Google Analytics');
    return {
      ...NO_NUMBERS,
      day: day.date,
      sales: has('Shopify') ? day.sales : null,
      leads: has('Meta ads') ? day.metaLeads : null,
      sessions: visits ? day.sessions : null,
    };
  });
}

async function campaignsOf(data: Overview, accountIds: string[]): Promise<CampaignNumbers[]> {
  if (data.campaigns.length === 0) return [];
  // The desk's campaign rows have no leads.
  const leads = await prisma.adInsightDaily.groupBy({
    by: ['entityId'],
    where: {
      adAccountId: { in: accountIds },
      level: 'campaign',
      date: { gte: dayToDate(data.range.from), lte: dayToDate(data.range.to) },
    },
    _sum: { leads: true },
  });
  const leadsBy = new Map(leads.map((row) => [row.entityId, row._sum?.leads ?? 0]));
  return data.campaigns.map(({ id, name, objective, spend, purchases, revenue }) => ({
    id,
    name,
    objective,
    spend,
    purchases,
    revenue,
    leads: leadsBy.get(id) ?? 0,
  }));
}

async function postsOf(gc: GrowthClient, from: string, to: string, timeZone: string) {
  const channels = await prisma.socialIntegration.findMany({
    where: { organizationId: gc.organizationId, customerId: gc.customerId, deletedAt: null },
    select: { id: true, providerIdentifier: true },
  });
  const providers = new Map(channels.map((row) => [row.id, row.providerIdentifier]));
  const rows = await prisma.socialExternalPost.findMany({
    where: {
      integrationId: { in: [...providers.keys()] },
      publishedAt: zonedDayRange(from, to, timeZone),
      type: { in: PUBLISHED_POST_TYPE_VALUES },
    },
    orderBy: { publishedAt: 'asc' },
    take: 200,
    select: { integrationId: true, caption: true, publishedAt: true, likes: true, comments: true },
  });
  return rows.map((row) => ({
    provider: providers.get(row.integrationId) ?? '',
    day: dayIn(timeZone, row.publishedAt),
    text: row.caption ?? '',
    likes: row.likes,
    comments: row.comments,
  }));
}

function clock(date: Date, timeZone: string): string {
  const { hour, minute } = toLocal(date, timeZone);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** This client's own rows of its content sheet; none when it is not clear whose rows they are. */
async function sheetRowsOf(gc: GrowthClient) {
  const none = { rows: [], error: null };
  const settings = await prisma.socialGrowthSettings.findFirst({
    where: { organizationId: gc.organizationId, customerId: gc.customerId },
    select: { contentSheetUrl: true, contentSheetTab: true, contentSheetBrand: true },
  });
  const link = linkFromRow(settings);
  if (!settings || !link) return none;
  try {
    const { rows, problem } = await readClientSheet(gc, settings, link);
    return problem ? { rows: [], error: problem } : { rows, error: null };
  } catch (error) {
    return {
      rows: [],
      error: error instanceof HttpError ? error.message : 'Could not read the sheet from Google.',
    };
  }
}

/** A row of the sheet without a status, or with one that says the post is settled. */
const isAgreed = (status: string | null) =>
  !status ||
  (/\b(approved|scheduled|final|ready|planned)\b/i.test(status) &&
    !/\b(not|un|to be|pending|waiting|review|approval)\b/i.test(status));

/** What is coming: scheduled posts, then rows of the content sheet for days without a post. */
export async function plannedOf(gc: GrowthClient, from: string, to: string, timeZone: string) {
  const [posts, sheet] = await Promise.all([
    prisma.socialPost.findMany({
      where: {
        organizationId: gc.organizationId,
        customerId: gc.customerId,
        deletedAt: null,
        parentPostId: null,
        state: { in: ['QUEUE', 'DRAFT', 'PUBLISHED'] },
        publishDate: zonedDayRange(from, to, timeZone),
      },
      orderBy: { publishDate: 'asc' },
      take: 200,
      select: {
        group: true,
        state: true,
        approvalStep: true,
        publishDate: true,
        title: true,
        content: true,
      },
    }),
    sheetRowsOf(gc),
  ]);
  const groups = [...new Map(posts.map((post) => [post.group, post])).values()];
  const planned: PlannedPost[] = groups
    // Already out counts too: the report of yesterday is often made after the first post of today.
    .filter((post) => ['scheduled', 'posted'].includes(contentStage(post)))
    .map((post) => ({
      day: dayIn(timeZone, post.publishDate),
      time: clock(post.publishDate, timeZone),
      text: post.title?.trim() || post.content,
      format: null,
    }));
  const booked = new Set(groups.map((post) => dayIn(timeZone, post.publishDate)));
  let held = groups.filter((post) => hasHold([{ content: post.content }])).length;
  let withoutCaption = 0;
  let notAgreed = 0;
  for (const { dateValue, values } of sheet.rows) {
    if (!dateValue || dateValue < from || dateValue > to || booked.has(dateValue)) continue;
    if (isClosed(values)) continue;
    if (!isAgreed(pickValue(values, STATUS_HINTS))) {
      notAgreed += 1;
      continue;
    }
    // Only the caption: topics, scripts and notes in the sheet are the team's own words.
    const draft = draftText(values);
    if (!('text' in draft)) withoutCaption += 1;
    else if (isOnHold(draft.text)) held += 1;
    else {
      planned.push({
        day: dateValue,
        time: null,
        text: draft.text,
        format: pickValue(values, FORMAT_HINTS),
      });
    }
  }
  planned.sort((a, b) => a.day.localeCompare(b.day));
  return {
    planned,
    held,
    withoutCaption,
    inReview:
      notAgreed +
      groups.filter((post) => ['draft', 'internal_review', 'rejected'].includes(contentStage(post)))
        .length,
    sheetError: sheet.error,
  };
}

const AD_ACTIONS: Record<string, (name: string, after: unknown) => string> = {
  budget: (name) => `Budget changed: ${name}.`,
  duplicate: (name) => `New copy made to test: ${name}.`,
  create_lead_campaign: (name) => `New lead campaign made: ${name}.`,
  status: (name, after) => {
    const status = (after as { status?: string } | null)?.status;
    return status === 'PAUSED'
      ? `Paused: ${name}.`
      : status === 'ACTIVE'
        ? `Turned on: ${name}.`
        : `Turned on or off: ${name}.`;
  },
};

/**
 * What the team did: its change log, ad changes made here and new blogs. Finished tasks go to the
 * team only: their titles are written for the team, not for the client.
 */
async function improvedOf(
  gc: GrowthClient,
  accountIds: string[],
  from: string,
  to: string,
  timeZone: string
) {
  const { organizationId, customerId } = gc;
  const at = zonedDayRange(from, to, timeZone);
  const [changes, adChanges, tasks, blogs] = await Promise.all([
    prisma.socialChangeLog.findMany({
      where: { organizationId, customerId, createdAt: at },
      orderBy: { createdAt: 'asc' },
      take: 10,
      select: { place: true, what: true },
    }),
    prisma.adChangeLog.findMany({
      where: {
        organizationId,
        adAccountId: { in: accountIds },
        createdAt: at,
        result: 'ok',
      },
      orderBy: { createdAt: 'asc' },
      take: 10,
      select: { action: true, entityName: true, after: true },
    }),
    prisma.socialTask.findMany({
      // Post tasks close by themselves when a post moves on; that is not work to report.
      where: {
        organizationId,
        customerId,
        status: 'done',
        doneAt: at,
        doneById: { not: null },
        source: { not: 'post' },
      },
      orderBy: { doneAt: 'asc' },
      take: 10,
      select: { title: true },
    }),
    prisma.socialBlog.findMany({
      where: { organizationId, customerId, status: 'published', publishedAt: at },
      take: 5,
      select: { title: true },
    }),
  ]);
  const lines = [
    ...changes.map((row) => `${row.place}: ${row.what}`),
    ...adChanges.flatMap((row) => {
      const line = AD_ACTIONS[row.action];
      return line ? [line(row.entityName.replace(/\s+/g, ' ').trim(), row.after)] : [];
    }),
    ...blogs.map((row) => `New blog: ${row.title}`),
  ];
  const tidy = (line: string) => cutText(line.replace(/\s+/g, ' ').trim(), 300);
  return {
    improved: [...new Set(lines.map(tidy))].slice(0, 8),
    doneTasks: tasks.map((row) => tidy(row.title)),
  };
}

interface Loaded {
  input: ReportInput;
  sources: ReportSources;
}

async function load(
  gc: GrowthClient,
  kind: PeriodReportKind,
  from: string,
  to: string
): Promise<Loaded> {
  const { organizationId, customerId } = gc;
  const timeZone = await orgTimeZone(organizationId);
  const daily = kind === 'daily';
  const read = (start: string, end: string) =>
    overview(gc, { preset: 'custom', from: start, to: end });
  const month = daily ? null : monthRanges(to);

  const [customer, now, before, other, monthNow, monthBefore, summary] = await Promise.all([
    prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId },
      select: { portalTabs: true },
    }),
    read(from, to),
    daily ? read(shiftDay(to, -1), shiftDay(to, -1)) : read(shiftDay(from, -7), shiftDay(to, -7)),
    daily ? read(shiftDay(to, -7), shiftDay(to, -7)) : null,
    month ? read(month.nowFrom, to) : null,
    month ? read(month.beforeFrom, month.beforeTo) : null,
    insightsSummary(gc.scope, { from, to, label: 'Report' }, { includeAds: true, timeZone }),
  ]);
  const insights = summary.clients[0];
  if (!insights) throw new HttpError(404, 'Client not found');

  // The report is for the client, so it follows the client's own "ad spend" switch.
  const showSpend = isPortalAdSpendVisible({
    portalTabs: parsePortalTabsConfig(customer?.portalTabs),
  });
  const sources = await readSources(gc, { from, to }, timeZone, insights);
  const { late, broken } = sources;

  const accounts = await prisma.adAccount.findMany({
    where: { organizationId, customerId, isAgencyAccount: false },
    select: { id: true },
  });
  const accountIds = accounts.map((account) => account.id);
  const [campaignsNow, campaignsBefore, posts, plan, work, pendingAds, waiting, leads, store] =
    await Promise.all([
      campaignsOf(now, accountIds),
      campaignsOf(before, accountIds),
      postsOf(gc, from, to, timeZone),
      plannedOf(gc, shiftDay(to, 1), shiftDay(to, daily ? 1 : 7), timeZone),
      improvedOf(gc, accountIds, from, to, timeZone),
      prisma.socialAdPlanItem.findMany({
        where: { organizationId, customerId, status: 'pending' },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
      prisma.socialPost.groupBy({
        by: ['group'],
        where: {
          organizationId,
          customerId,
          deletedAt: null,
          parentPostId: null,
          state: { not: 'PUBLISHED' },
          approvalStep: 'CLIENT',
          // An answer to a post whose day has passed no longer helps.
          publishDate: { gte: new Date() },
        },
      }),
      prisma.socialLead.groupBy({
        by: ['stage', 'assigneeId'],
        where: { organizationId, customerId, createdAt: zonedDayRange(from, to, timeZone) },
        _count: { _all: true },
      }),
      prisma.socialShopifyStore.findFirst({
        where: { organizationId, customerId },
        select: { insights: true, insightsAt: true },
      }),
    ]);

  const teamNotes: string[] = [
    ...late.map(
      (name) =>
        `${name} has not been read since this period ended, so its numbers are left out. Make the report again after the next sync.`
    ),
    ...broken.map(({ name, reason }) => `${name} is left out: ${reason}`),
  ];
  const googleError = [now, before, other, monthNow, monthBefore].find(
    (data) => data?.googleError
  )?.googleError;
  if (googleError) {
    teamNotes.push(
      `Google Ads could not be read for all dates, so ad spend is left out there: ${googleError}`
    );
  }
  if (now.hasAds && !showSpend) {
    teamNotes.push(
      'This client does not see ad spend (switch in the client portal settings), so spend and campaigns are left out.'
    );
  }
  if (now.hasGoogleAds && !sources.allGoogleAds) {
    teamNotes.push(
      'This client has more than one Google Ads account and only the first is read, so ad spend and leads are left out.'
    );
  }
  if (sources.visitsStillCounting && sources.covers('Google Analytics', from)) {
    teamNotes.push(
      'Google Analytics can still add visits to the last day for up to two days. Make the report again later for the final number.'
    );
  }
  if (now.store.connected && !sources.storeVisits) {
    teamNotes.push('Shopify does not give the store visits, so they are left out.');
  }
  if (now.hasAds && !now.adCurrency) {
    teamNotes.push('The ad accounts use different currencies, so ad spend is left out.');
  } else if (now.hasAds && now.store.connected && now.store.currency !== now.adCurrency) {
    teamNotes.push('Sales and ad spend are in different currencies, so they are not compared.');
  }
  const instagram = insights.social.channels.filter((channel) => channel.provider === 'instagram');
  if (instagram.length > 0 && instagram.every((channel) => channel.reach === null)) {
    teamNotes.push(
      'Instagram reach is missing for these dates; only likes and comments are shown.'
    );
  }
  if (insights.social.state === 'error' && insights.social.reason)
    teamNotes.push(insights.social.reason);
  if (plan.held > 0) teamNotes.push(`Planned posts with an open [HOLD]: ${plan.held}.`);
  if (plan.inReview > 0) {
    teamNotes.push(
      `Posts for the next ${daily ? 'day' : 'week'} still waiting inside the team: ${plan.inReview}. They are not in the plan.`
    );
  }
  if (plan.withoutCaption > 0) {
    teamNotes.push(
      `Rows of the content sheet without a caption: ${plan.withoutCaption}. They are not in the plan.`
    );
  }
  if (work.doneTasks.length > 0) {
    teamNotes.push(
      `Tasks finished in these dates, for "What we improved" if the client should read them: ${work.doneTasks.join('; ')}.`
    );
  }
  if (plan.sheetError) teamNotes.push(`Content sheet: ${plan.sheetError}`);
  if (!daily && pendingAds.length > 0) {
    teamNotes.push(
      `The oldest ad waiting for approval was written on ${dayIn(timeZone, pendingAds[0].createdAt)}. Look at these ads again before you ask the client.`
    );
  }
  const count = (rows: typeof leads) => rows.reduce((n, row) => n + row._count._all, 0);
  const untouched = count(leads.filter((row) => row.stage === 'new'));
  if (untouched > 0) {
    const nobody = count(leads.filter((row) => row.stage === 'new' && !row.assigneeId));
    teamNotes.push(
      `Leads of these dates still marked New: ${untouched} of ${count(leads)}${nobody > 0 ? `, ${nobody} without a person` : ''}.`
    );
  }

  // Stock is read some times a day; an old reading would send the client looking for nothing.
  const stockIsFresh = Boolean(
    store?.insightsAt && Date.now() - store.insightsAt.getTime() < 36 * 3600000
  );
  const stock = stockIsFresh ? ((store?.insights as StoreInsights | null)?.stock ?? []) : [];

  return {
    sources,
    input: {
      kind,
      from,
      to,
      currency: now.store.currency ?? now.adCurrency ?? 'INR',
      sameCurrency: !now.store.currency || now.store.currency === now.adCurrency,
      adCurrency: now.adCurrency,
      hasStore: now.store.connected,
      hasAds: now.hasAds,
      hasMetaAds: now.hasMetaAds && sources.covers('Meta ads', from),
      hasGoogleAds: now.hasGoogleAds,
      visitsStillCounting: sources.visitsStillCounting,
      periods: [now, before, ...(other ? [other] : [])].map((data) =>
        numbersOf(data, sources, showSpend)
      ),
      month:
        month && monthNow && monthBefore
          ? {
              ...month,
              now: numbersOf(monthNow, sources, showSpend),
              before: numbersOf(monthBefore, sources, showSpend),
            }
          : null,
      // Google's conversions have no day of their own here, so a chart of leads would be short.
      days:
        daily || (!now.store.connected && now.hasGoogleAds)
          ? null
          : { now: daysOf(now, sources), before: daysOf(before, sources) },
      campaigns: {
        now: showSpend && sources.covers('Meta ads', from) ? campaignsNow : [],
        before: showSpend && sources.covers('Meta ads', before.range.from) ? campaignsBefore : [],
      },
      posts,
      planned: plan.planned,
      improved: work.improved,
      pendingAds: pendingAds.length,
      waitingForClient: waiting.length,
      emptyStock: stock
        .filter((row) => row.selling && row.quantity <= 0)
        .map((row) => ({
          name: `${shortCaption(row.product)}${row.variant ? `, ${cutText(row.variant, 40)}` : ''}`,
          quantity: row.quantity,
        })),
      teamNotes,
    },
  };
}

const day = (date: Date) => date.toISOString().slice(0, 10);

function toDto(row: SocialPeriodReport, names: Map<string, string>): PeriodReport {
  return {
    id: row.id,
    kind: row.kind as PeriodReportKind,
    periodStart: day(row.periodStart),
    periodEnd: day(row.periodEnd),
    headline: row.headline,
    facts: row.facts as unknown as ReportFacts,
    lines: row.lines as unknown as ReportLines,
    teamNotes: row.teamNotes as unknown as string[],
    status: row.status === 'approved' ? 'approved' : 'draft',
    approvedBy: row.approvedById ? (names.get(row.approvedById) ?? null) : null,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    madeAt: row.madeAt.toISOString(),
    version: row.updatedAt.toISOString(),
  };
}

async function autoSettings(gc: GrowthClient): Promise<PeriodReportSettings> {
  const row = await prisma.socialGrowthSettings.findFirst({
    where: { organizationId: gc.organizationId, customerId: gc.customerId },
    select: { dailyReportAuto: true, weeklyReportAuto: true },
  });
  return {
    dailyReportAuto: row?.dailyReportAuto ?? false,
    weeklyReportAuto: row?.weeklyReportAuto ?? false,
  };
}

const keyOf = (gc: GrowthClient, kind: PeriodReportKind, from: string) => ({
  organizationId: gc.organizationId,
  customerId: gc.customerId,
  kind,
  periodStart: dayToDate(from),
});

/**
 * Writes the report. With `version` the open draft that was read gets the new numbers. A report
 * that is approved, or that someone changed since, is never written over.
 */
async function store(
  gc: GrowthClient,
  { input }: Loaded,
  version: string | null
): Promise<{ id: string; made: boolean }> {
  const built = buildPeriodReport(input);
  const data = {
    headline: built.headline,
    facts: built.facts as unknown as Prisma.InputJsonObject,
    lines: built.lines as unknown as Prisma.InputJsonObject,
    teamNotes: built.teamNotes,
    madeAt: new Date(),
  };
  const key = keyOf(gc, input.kind, input.from);
  if (version) {
    const { count } = await prisma.socialPeriodReport.updateMany({
      where: { ...key, status: 'draft', updatedAt: new Date(version) },
      data,
    });
    const known = await prisma.socialPeriodReport.findFirst({ where: key, select: { id: true } });
    if (known && count === 0) await periodReportsService.refuse(gc, known.id, 'draft');
    if (known) return { id: known.id, made: true };
  }
  try {
    const row = await prisma.socialPeriodReport.create({
      data: { ...key, periodEnd: dayToDate(input.to), ...data },
      select: { id: true },
    });
    return { id: row.id, made: true };
  } catch (error) {
    // Someone else, or the morning run, made it in the same moment.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
      throw error;
    }
    const row = await prisma.socialPeriodReport.findFirstOrThrow({
      where: key,
      select: { id: true },
    });
    return { id: row.id, made: false };
  }
}

export const periodReportsService = {
  /** The newest reports of both kinds, and also `openId`, which may be an older one. */
  async list(
    gc: GrowthClient,
    canApprove: boolean,
    openId: string | null = null
  ): Promise<PeriodReportsResponse> {
    const { organizationId, customerId } = gc;
    const of = (kind: PeriodReportKind) =>
      prisma.socialPeriodReport.findMany({
        where: { organizationId, customerId, kind },
        orderBy: { periodEnd: 'desc' },
        take: LIST,
      });
    const [daily, weekly, open, settings] = await Promise.all([
      of('daily'),
      of('weekly'),
      openId
        ? prisma.socialPeriodReport.findFirst({ where: { id: openId, organizationId, customerId } })
        : null,
      autoSettings(gc),
    ]);
    const newest = [...daily, ...weekly];
    const rows = open && !newest.some((row) => row.id === open.id) ? [...newest, open] : newest;
    const people = await prisma.user.findMany({
      where: {
        organizationId,
        id: { in: [...new Set(rows.flatMap((row) => row.approvedById ?? []))] },
      },
      select: { id: true, name: true },
    });
    const names = new Map(people.map((person) => [person.id, person.name]));
    return {
      clientName: gc.customerName,
      reports: rows.map((row) => toDto(row, names)),
      settings,
      canApprove,
    };
  },

  /**
   * Makes the report for a day, or for the week that holds it. Default: the last one that is over.
   * A report that is there is only made again with the `version` that was read, so nobody's changes
   * get lost.
   */
  async make(
    gc: GrowthClient,
    kind: PeriodReportKind,
    chosen: string | null,
    version: string | null = null
  ) {
    const today = todayIn(await orgTimeZone(gc.organizationId));
    const { from, to } = chosen ? reportRange(kind, chosen) : lastFinished(kind, today);
    if (to >= today) {
      throw new HttpError(
        400,
        kind === 'daily' ? 'Pick a day that is over.' : 'Pick a week that is over.'
      );
    }
    if (daysBetween(to, today).length > MAX_AGE_DAYS) {
      throw new HttpError(400, `Pick one of the last ${MAX_AGE_DAYS} days.`);
    }
    if (!version) {
      const known = await prisma.socialPeriodReport.findFirst({
        where: keyOf(gc, kind, from),
        select: { id: true },
      });
      if (known) return { id: known.id, made: false };
    }
    return store(gc, await load(gc, kind, from, to), version);
  },

  /** Changes the wording of a draft. The numbers stay as they were read. */
  async update(
    gc: GrowthClient,
    id: string,
    input: { version: string; headline?: string; lines?: ReportLines }
  ) {
    const res = await prisma.socialPeriodReport.updateMany({
      where: {
        id,
        organizationId: gc.organizationId,
        customerId: gc.customerId,
        status: 'draft',
        updatedAt: new Date(input.version),
      },
      data: {
        ...(input.headline === undefined ? {} : { headline: input.headline }),
        ...(input.lines === undefined
          ? {}
          : { lines: input.lines as unknown as Prisma.InputJsonObject }),
      },
    });
    if (res.count === 0) await this.refuse(gc, id, 'draft');
  },

  /** Marks a report as read and right, or opens it again. Sends nothing to anyone. */
  async setApproved(
    gc: GrowthClient,
    id: string,
    { approved, version }: { approved: boolean; version: string },
    userId: string
  ) {
    const needed = approved ? 'draft' : 'approved';
    const res = await prisma.socialPeriodReport.updateMany({
      where: {
        id,
        organizationId: gc.organizationId,
        customerId: gc.customerId,
        status: needed,
        // Only what this person has read can be approved.
        updatedAt: new Date(version),
      },
      data: approved
        ? { status: 'approved', approvedById: userId, approvedAt: new Date() }
        : { status: 'draft', approvedById: null, approvedAt: null },
    });
    if (res.count === 0) await this.refuse(gc, id, needed);
  },

  /** Says why a change was not taken. */
  async refuse(gc: GrowthClient, id: string, needed: PeriodReport['status']): Promise<never> {
    const row = await prisma.socialPeriodReport.findFirst({
      where: { id, organizationId: gc.organizationId, customerId: gc.customerId },
      select: { status: true },
    });
    if (!row) throw new HttpError(404, 'Report not found');
    throw new HttpError(
      409,
      row.status === needed
        ? 'Someone changed this report in the meantime. Close it, read it again, then try once more.'
        : needed === 'draft'
          ? 'This report is approved. Open it again first to change it.'
          : 'This report is already open.'
    );
  },

  async saveSettings(gc: GrowthClient, input: Partial<PeriodReportSettings>) {
    const { organizationId, customerId } = gc;
    await prisma.socialGrowthSettings.upsert({
      where: { customerId },
      update: input,
      create: { organizationId, customerId, ...input },
    });
    return autoSettings(gc);
  },

  /**
   * Worker, hourly: makes the missing drafts of clients that have it switched on. A late source is
   * waited for until 1 PM; then the draft is made without its numbers and says so to the team.
   */
  async runDue(now = new Date()): Promise<number> {
    const rows = await prisma.socialGrowthSettings.findMany({
      where: { OR: [{ dailyReportAuto: true }, { weeklyReportAuto: true }] },
      select: {
        organizationId: true,
        customerId: true,
        dailyReportAuto: true,
        weeklyReportAuto: true,
      },
    });
    let made = 0;
    for (const row of rows) {
      const { organizationId, customerId } = row;
      const timeZone = await orgTimeZone(organizationId);
      const { hour } = toLocal(now, timeZone);
      if (hour < AUTO_FROM_HOUR) continue;
      const customer = await prisma.socialCustomer.findFirst({
        where: {
          id: customerId,
          organizationId,
          deletedAt: null,
          organization: { deletedAt: null, status: 'ACTIVE' },
        },
        select: { name: true },
      });
      if (!customer) continue;
      const gc: GrowthClient = {
        scope: workerScope(organizationId, customerId),
        organizationId,
        customerId,
        customerName: customer.name,
      };
      const kinds: PeriodReportKind[] = [
        ...(row.dailyReportAuto ? (['daily'] as const) : []),
        ...(row.weeklyReportAuto ? (['weekly'] as const) : []),
      ];
      for (const kind of kinds) {
        try {
          const { from, to } = lastFinished(kind, todayIn(timeZone, now));
          const known = await prisma.socialPeriodReport.findFirst({
            where: keyOf(gc, kind, from),
            select: { id: true },
          });
          if (known) continue;
          const loaded = await load(gc, kind, from, to);
          if (loaded.sources.late.length > 0 && hour < AUTO_WAIT_UNTIL_HOUR) continue;
          // Never over a report that a person made while the numbers were read.
          if ((await store(gc, loaded, null)).made) made += 1;
        } catch (error) {
          console.error(`[growth-worker] ${kind} report failed for ${customerId}`, error);
        }
      }
    }
    return made;
  },
};
