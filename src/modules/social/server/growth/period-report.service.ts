import 'server-only';
import { DEFAULT_ORG_TIMEZONE, todayIn, zonedDayRange } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { toLocal } from '@/shared/lib/zoned-time';
import { HttpError } from '@/shared/server/http-error';
import { orgTimeZone } from '@/shared/server/org-time-zone';
import type { Prisma, SocialPeriodReport } from '@/generated/prisma/client';
import { PUBLISHED_POST_TYPE_VALUES } from '../../config/published-posts';
import { hasHold } from '../../config/hold';
import { dayIn } from '../../lib/portal-calendar';
import type {
  PeriodReport,
  PeriodReportKind,
  PeriodReportSettings,
  PeriodReportsResponse,
  ReportFacts,
  ReportLines,
} from '../../types/period-report';
import type { ClientInsights } from '../../types/insights';
import type { StoreInsights } from '../../types/store-insights';
import { insightsSummary } from '../insights/insights.service';
import { contentSheetService } from './content-sheet.service';
import { dayToDate, daysBetween, shiftDay } from './growth-metrics';
import { workerScope, type GrowthClient } from './growth-scope';
import { overview } from './growth.service';
import { contentStage } from './records.service';
import {
  buildPeriodReport,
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
/** Reports are made by themselves from this hour in India, when the night's numbers are in. */
const AUTO_FROM_HOUR = 10;
/** A late source is waited for until this hour; after it the report is made without its numbers. */
const AUTO_WAIT_UNTIL_HOUR = 13;
/** A report of older days would read numbers that are no longer kept in full. */
const MAX_AGE_DAYS = 90;

type Overview = Awaited<ReturnType<typeof overview>>;
type SourceName = 'Shopify' | 'Meta ads' | 'Google Analytics';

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
function numbersOf(data: Overview, missing: Set<SourceName>): PeriodNumbers {
  const t = data.totals;
  const store = data.store.connected;
  const ads = data.hasAds && !missing.has('Meta ads');
  const noSessions = store ? missing.has('Shopify') : missing.has('Google Analytics');
  return {
    sales: missing.has('Shopify') ? null : t.sales,
    orders: missing.has('Shopify') ? null : t.orders,
    sessions: noSessions ? null : t.sessions,
    // Google did not answer: Meta's part alone would look like all of the spend.
    spend: ads && !data.googleError ? t.spend : null,
    adPurchases: ads ? t.metaPurchases : null,
    adRevenue: ads ? t.metaRevenue : null,
    leads: ads && t.metaLeads !== null ? t.metaLeads + (t.googleConversions ?? 0) : null,
  };
}

function daysOf(data: Overview, missing: Set<SourceName>) {
  return data.days.map((day) => {
    const store = data.store.connected;
    return {
      ...NO_NUMBERS,
      day: day.date,
      sales: missing.has('Shopify') ? null : day.sales,
      leads: missing.has('Meta ads') ? null : day.metaLeads,
      sessions: missing.has(store ? 'Shopify' : 'Google Analytics') ? null : day.sessions,
    };
  });
}

/** Which connected sources have not been read since the last day of the report ended. */
export function lateSources(
  insights: Pick<ClientInsights, 'shopify' | 'metaAds' | 'website'>,
  endedAt: Date,
  adsSpentLately: boolean
): { late: SourceName[]; broken: { name: SourceName; reason: string }[] } {
  const late: SourceName[] = [];
  const broken: { name: SourceName; reason: string }[] = [];
  const check = (name: SourceName, source: ClientInsights['shopify' | 'metaAds' | 'website']) => {
    if (source.state === 'not_connected' || source.state === 'hidden') return;
    const readAfter = source.lastSyncedAt !== null && new Date(source.lastSyncedAt) >= endedAt;
    if (readAfter) return;
    if (source.state === 'error')
      broken.push({ name, reason: source.reason ?? 'It needs a new login.' });
    else late.push(name);
  };
  check('Shopify', insights.shopify);
  // An account without running ads gets no new rows, so its last read says nothing.
  if (adsSpentLately || insights.metaAds.state === 'error') check('Meta ads', insights.metaAds);
  if (insights.shopify.state === 'not_connected') check('Google Analytics', insights.website);
  return { late, broken };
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

/** What is coming: scheduled posts, then dated rows of the content sheet that are not in the Calendar. */
async function plannedOf(gc: GrowthClient, from: string, to: string, timeZone: string) {
  const [posts, sheet] = await Promise.all([
    prisma.socialPost.findMany({
      where: {
        organizationId: gc.organizationId,
        customerId: gc.customerId,
        deletedAt: null,
        parentPostId: null,
        state: { in: ['QUEUE', 'DRAFT'] },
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
    contentSheetService.status(gc, { canConnect: false }),
  ]);
  const groups = [...new Map(posts.map((post) => [post.group, post])).values()];
  const scheduled = groups.filter((post) => contentStage(post) === 'scheduled');
  const planned: PlannedPost[] = scheduled.map((post) => ({
    day: dayIn(timeZone, post.publishDate),
    time: clock(post.publishDate, timeZone),
    text: post.title?.trim() || post.content,
    format: null,
  }));
  const booked = new Set(groups.map((post) => dayIn(timeZone, post.publishDate)));
  for (const row of sheet.rows) {
    if (row.date < from || row.date > to || row.inCalendar || booked.has(row.date)) continue;
    planned.push({ day: row.date, time: null, text: row.content, format: row.format });
  }
  planned.sort((a, b) => a.day.localeCompare(b.day));
  return {
    planned,
    held: groups.filter((post) => hasHold([{ content: post.content }])).length,
    inReview: groups.filter((post) =>
      ['draft', 'internal_review', 'rejected'].includes(contentStage(post))
    ).length,
    sheetError: sheet.link ? sheet.error : null,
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

/** What the team did: its change log, ad changes made here, finished tasks and new blogs. */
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
    ...tasks.map((row) => row.title),
    ...blogs.map((row) => `New blog: ${row.title}`),
  ];
  return [...new Set(lines.map((line) => line.replace(/\s+/g, ' ').trim().slice(0, 300)))].slice(
    0,
    8
  );
}

interface Loaded {
  input: ReportInput;
  late: SourceName[];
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
  const endedAt = zonedDayRange(from, to, timeZone).lt;

  const [now, before, other, monthNow, monthBefore, summary] = await Promise.all([
    read(from, to),
    daily ? read(shiftDay(to, -1), shiftDay(to, -1)) : read(shiftDay(from, -7), shiftDay(to, -7)),
    daily ? read(shiftDay(to, -7), shiftDay(to, -7)) : null,
    month ? read(month.nowFrom, to) : null,
    month ? read(month.beforeFrom, month.beforeTo) : null,
    insightsSummary(gc.scope, { from, to, label: 'Report' }, { includeAds: true, timeZone }),
  ]);
  const insights = summary.clients[0];
  if (!insights) throw new HttpError(404, 'Client not found');

  const adsSpentLately = (now.totals.metaSpend ?? 0) > 0 || (before.totals.metaSpend ?? 0) > 0;
  const { late, broken } = lateSources(insights, endedAt, adsSpentLately);
  const missing = new Set<SourceName>([...late, ...broken.map((row) => row.name)]);

  const accounts = await prisma.adAccount.findMany({
    where: { organizationId, customerId, isAgencyAccount: false },
    select: { id: true },
  });
  const accountIds = accounts.map((account) => account.id);
  const [campaignsNow, campaignsBefore, posts, plan, improved, pendingAds, waiting, leads, store] =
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
  if (now.googleError)
    teamNotes.push(`Google Ads could not be read, so ad spend is left out: ${now.googleError}`);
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
    late,
    input: {
      kind,
      from,
      to,
      currency: now.store.currency ?? now.adCurrency ?? 'INR',
      sameCurrency: !now.store.currency || now.store.currency === now.adCurrency,
      adCurrency: now.adCurrency,
      hasStore: now.store.connected,
      hasAds: now.hasAds && !missing.has('Meta ads'),
      hasGoogleAds: now.hasGoogleAds,
      periods: [now, before, ...(other ? [other] : [])].map((data) => numbersOf(data, missing)),
      month:
        month && monthNow && monthBefore
          ? {
              ...month,
              now: numbersOf(monthNow, missing),
              before: numbersOf(monthBefore, new Set()),
            }
          : null,
      // Google's conversions have no day of their own here, so a chart of leads would be short.
      days:
        daily || (!now.store.connected && now.hasGoogleAds)
          ? null
          : { now: daysOf(now, missing), before: daysOf(before, new Set()) },
      campaigns: { now: missing.has('Meta ads') ? [] : campaignsNow, before: campaignsBefore },
      posts,
      planned: plan.planned,
      improved,
      pendingAds: pendingAds.length,
      waitingForClient: waiting.length,
      emptyStock: stock
        .filter((row) => row.selling && row.quantity <= 0)
        .map((row) => ({
          name: `${shortCaption(row.product)}${row.variant ? `, ${row.variant}` : ''}`,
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

/** Writes the report, never over one that a person has approved. */
async function store(gc: GrowthClient, { input }: Loaded): Promise<string> {
  const { organizationId, customerId } = gc;
  const { kind, from, to } = input;
  const built = buildPeriodReport(input);
  const data = {
    headline: built.headline.slice(0, 500),
    facts: built.facts as unknown as Prisma.InputJsonObject,
    lines: built.lines as unknown as Prisma.InputJsonObject,
    teamNotes: built.teamNotes,
    madeAt: new Date(),
  };
  const key = { organizationId, customerId, kind, periodStart: dayToDate(from) };
  const updated = await prisma.socialPeriodReport.updateMany({
    where: { ...key, status: 'draft' },
    data,
  });
  if (updated.count === 0) {
    const known = await prisma.socialPeriodReport.findFirst({ where: key, select: { id: true } });
    if (known) {
      throw new HttpError(409, 'This report is approved. Reopen it first to make it again.');
    }
    const row = await prisma.socialPeriodReport.create({
      data: { ...key, periodEnd: dayToDate(to), ...data },
      select: { id: true },
    });
    return row.id;
  }
  const row = await prisma.socialPeriodReport.findFirstOrThrow({
    where: key,
    select: { id: true },
  });
  return row.id;
}

export const periodReportsService = {
  async list(gc: GrowthClient, canApprove: boolean): Promise<PeriodReportsResponse> {
    const { organizationId, customerId } = gc;
    const of = (kind: PeriodReportKind) =>
      prisma.socialPeriodReport.findMany({
        where: { organizationId, customerId, kind },
        orderBy: { periodEnd: 'desc' },
        take: LIST,
      });
    const [daily, weekly, settings] = await Promise.all([
      of('daily'),
      of('weekly'),
      autoSettings(gc),
    ]);
    const rows = [...daily, ...weekly];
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

  /** Makes the report for a day, or for the week that holds it. Default: the last one that is over. */
  async make(gc: GrowthClient, kind: PeriodReportKind, chosen: string | null) {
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
    return { id: await store(gc, await load(gc, kind, from, to)) };
  },

  /** Changes the wording of a draft. The numbers stay as they were read. */
  async update(gc: GrowthClient, id: string, input: { headline?: string; lines?: ReportLines }) {
    const res = await prisma.socialPeriodReport.updateMany({
      where: { id, organizationId: gc.organizationId, customerId: gc.customerId, status: 'draft' },
      data: {
        ...(input.headline === undefined ? {} : { headline: input.headline }),
        ...(input.lines === undefined
          ? {}
          : { lines: input.lines as unknown as Prisma.InputJsonObject }),
      },
    });
    if (res.count === 0)
      await this.refuse(gc, id, 'This report is approved. Reopen it first to change it.');
  },

  /** Marks a report as read and right, or opens it again. Sends nothing to anyone. */
  async setApproved(gc: GrowthClient, id: string, approved: boolean, userId: string) {
    const res = await prisma.socialPeriodReport.updateMany({
      where: {
        id,
        organizationId: gc.organizationId,
        customerId: gc.customerId,
        status: approved ? 'draft' : 'approved',
      },
      data: approved
        ? { status: 'approved', approvedById: userId, approvedAt: new Date() }
        : { status: 'draft', approvedById: null, approvedAt: null },
    });
    if (res.count === 0) {
      await this.refuse(
        gc,
        id,
        approved ? 'This report is already approved.' : 'This report is already open.'
      );
    }
  },

  async refuse(gc: GrowthClient, id: string, message: string): Promise<never> {
    const row = await prisma.socialPeriodReport.findFirst({
      where: { id, organizationId: gc.organizationId, customerId: gc.customerId },
      select: { id: true },
    });
    throw row ? new HttpError(409, message) : new HttpError(404, 'Report not found');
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
    const { hour } = toLocal(now, DEFAULT_ORG_TIMEZONE);
    if (hour < AUTO_FROM_HOUR) return 0;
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
          const { from, to } = lastFinished(kind, todayIn(await orgTimeZone(organizationId), now));
          const known = await prisma.socialPeriodReport.findFirst({
            where: { organizationId, customerId, kind, periodStart: dayToDate(from) },
            select: { id: true },
          });
          if (known) continue;
          const loaded = await load(gc, kind, from, to);
          if (loaded.late.length > 0 && hour < AUTO_WAIT_UNTIL_HOUR) continue;
          await store(gc, loaded);
          made += 1;
        } catch (error) {
          console.error(`[growth-worker] ${kind} report failed for ${customerId}`, error);
        }
      }
    }
    return made;
  },
};
