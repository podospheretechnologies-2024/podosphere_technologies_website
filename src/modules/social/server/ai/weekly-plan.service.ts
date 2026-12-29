import 'server-only';
import { z } from 'zod';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { type ClientScope, scopeWhere } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { BRAND_KIT_FIELDS } from '../../config/brand-kit';
import { MAIN_DAILY_METRICS } from '../../config/daily-metrics';
import { preferPages } from '../../config/channel-traits';
import { isOnHold } from '../../config/hold';
import { publishProblem, type PublishRuleMedia } from '../../config/publish-rules';
import { TAG_DEFAULT_COLOR } from '../../config/settings';
import { analyticsService } from '../analytics/analytics.service';
import { approvalService } from '../approvals/approval.service';
import { planService } from '../billing/plan.service';
import { notificationService } from '../notifications/notification.service';
import { portalApprovalAlertService } from '../portal/portal-approval-alert.service';
import { postService } from '../posts/post.service';
import { tagRepository } from '../tags/tag.repository';
import { loadIdeaLines } from '../ai-team/research.store';
import { aiService } from './ai.service';
import { aiSettingsService } from './ai-settings.service';
import { askClaude } from './claude.client';
import { brandKitService } from './brand-kit.service';
import {
  campaignFact,
  campaignTask,
  holdUnknownFacts,
  isSameTopic,
  longDay,
  optionText,
  topicsFact,
  type PlanTheme,
} from './campaign-theme.prompt';
import {
  brandKitText,
  ensureThemeTag,
  loadActiveTheme,
  type ActiveTheme,
} from './campaign-theme.service';
import {
  inRange,
  isWholeWeek,
  monthRange,
  remainingWeeks,
  weekTarget,
  type CampaignWeek,
  type DayRange,
} from './campaign-theme.weeks';
import {
  busyWeekReason,
  freeDays,
  isDayTaken,
  loadPublishedCaptions,
  loadUsedTopics,
  loadWeekPosts,
  weekLabel,
  weekOccasionsFact,
  weekPostsFact,
  type WeekPost,
} from './weekly-plan.context';
import { loadFeedback, loadResults, WEEKLY_PLAN_TAG } from './weekly-plan.history';
import {
  editsFact,
  learnedFrom,
  learningRules,
  rejectionsFact,
  resultsFact,
  type PlanHistory,
} from './weekly-plan.learning';
import {
  AI_WEEKLY_PLAN_JOB,
  getWeeklyPlanQueue,
  type WeeklyPlanJobData,
} from './weekly-plan.queue';
import { nextPlanWeek, planSlot, type BestHour, type PlanWeek } from './weekly-plan.schedule';
import { learnWritingRules } from './writing-rules.learn';
import { writingRulesService } from './writing-rules.service';

const INSIGHT_LOOKBACK_DAYS = 28;
const POSTS_PER_WEEK_MIN = 3;
const POSTS_PER_WEEK_MAX = 7;
const WHOLE_WEEK: DayRange = { from: 0, to: 6 };
/** What `aiService.generateImage` saves; used to ask whether one image would be enough. */
const AI_IMAGE: PublishRuleMedia = { type: 'image', format: 'post', mimeType: 'image/png' };

const PlanPostFormat = z.object({
  dayOffset: z.number().int().min(0).max(6),
  content: z.string().min(1),
  platformHint: z.string().optional(),
  /** What the image should show; empty for a text-only post. */
  mediaBrief: z.string().optional(),
});
const WeeklyPlanFormat = z.object({
  posts: z.array(PlanPostFormat).min(POSTS_PER_WEEK_MIN).max(POSTS_PER_WEEK_MAX),
});
/** A week at the edge of a month can have one post; what is too much is left out afterwards. */
const CampaignWeekFormat = z.object({ posts: z.array(PlanPostFormat) });

/** One week of "Draft the month" (campaign-theme.drafts.ts). */
export interface CampaignRun {
  theme: PlanTheme;
  week: CampaignWeek;
  timeZone: string;
  /** False once the theme was ended or changed hands to another run. */
  isCurrent: () => Promise<boolean>;
}

type PlanChannel = { id: string; name: string; providerIdentifier: string };

async function loadPlanWeek(organizationId: string): Promise<{ week: PlanWeek; timeZone: string }> {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { timeZone: true },
  });
  const timeZone = resolveTimeZone(organization?.timeZone);
  return { week: nextPlanWeek(new Date(), timeZone), timeZone };
}

/** One plan per client and week: covers retries, the sweep and a second click. */
async function planExists(
  organizationId: string,
  customerId: string,
  week: PlanWeek
): Promise<boolean> {
  const post = await prisma.socialPost.findFirst({
    where: {
      organizationId,
      customerId,
      deletedAt: null,
      parentPostId: null,
      publishDate: { gte: week.start, lt: week.end },
      createdAt: { gte: week.plannedSince },
      tags: { some: { tag: { name: WEEKLY_PLAN_TAG } } },
    },
    select: { id: true },
  });
  return post !== null;
}

async function hasThemeDrafts(
  organizationId: string,
  customerId: string,
  tagId: string | null,
  range: { start: Date; end: Date }
): Promise<boolean> {
  if (!tagId) return false;
  const post = await prisma.socialPost.findFirst({
    where: {
      organizationId,
      customerId,
      deletedAt: null,
      parentPostId: null,
      publishDate: { gte: range.start, lt: range.end },
      tags: { some: { tagId } },
    },
    select: { id: true },
  });
  return post !== null;
}

/** Why no plan should be made for this client now, in words for the button. */
async function skipReason(
  organizationId: string,
  customerId: string,
  week: PlanWeek,
  timeZone: string,
  active: ActiveTheme | null
): Promise<string | null> {
  if (!(await aiSettingsService.isTextConfigured({ organizationId, customerIds: [customerId] }))) {
    return 'AI is not set up. Add an AI provider key for this client on the AI assistant page.';
  }
  if (await planExists(organizationId, customerId, week)) {
    return `The week of ${weekLabel(week)} already has a plan. Delete those posts first to make a new one.`;
  }
  if (active?.isDrafting) {
    return `The week of ${weekLabel(week)} is being drafted for the campaign theme "${active.theme.title}".`;
  }
  // In a week with days of another month, the campaign only filled its own; the rest is planned here.
  if (
    active &&
    isWholeWeek(week) &&
    (await hasThemeDrafts(organizationId, customerId, active.theme.tagId, week))
  ) {
    return `The week of ${weekLabel(week)} already has the drafts of the campaign theme "${active.theme.title}".`;
  }
  return busyWeekReason(week, await loadWeekPosts(organizationId, customerId, week, timeZone));
}

/** The days of a campaign week from tomorrow on; it can lose some while its job waits. */
function openWeek({ theme, week, timeZone }: CampaignRun): CampaignWeek | null {
  return (
    remainingWeeks(theme.month, new Date(), timeZone).find((item) => item.monday === week.monday) ??
    null
  );
}

function takenDays(posts: readonly WeekPost[], days: DayRange): number {
  return new Set(
    posts.filter((post) => inRange(days, post.dayOffset)).map((post) => post.dayOffset)
  ).size;
}

/** Why this week of "Draft the month" stays as it is, or null when it gets drafts. */
async function campaignSkipReason(
  organizationId: string,
  customerId: string,
  run: CampaignRun
): Promise<string | null> {
  const label = `The week of ${weekLabel(run.week.week)}`;
  const open = openWeek(run);
  if (!open) return `${label} is over.`;
  const month = monthRange(run.theme.month, run.timeZone);
  const { start, end } = run.week.week;
  const range = {
    start: start > month.start ? start : month.start,
    end: end < month.end ? end : month.end,
  };
  if (await hasThemeDrafts(organizationId, customerId, run.theme.tagId, range)) {
    return `${label} already has drafts of this theme.`;
  }
  const posts = await loadWeekPosts(organizationId, customerId, run.week.week, run.timeZone);
  return weekTarget(open.days, takenDays(posts, open.days)).max === 0
    ? `${label} already has enough posts.`
    : null;
}

/** The job id is shared by the sweep and the button, so a client is never planned twice at once. */
function enqueueGenerate(payload: WeeklyPlanJobData) {
  return getWeeklyPlanQueue().add(AI_WEEKLY_PLAN_JOB.generate, payload, {
    jobId: `weekly_plan_${payload.organizationId}_${payload.customerId}`,
    removeOnComplete: true,
    removeOnFail: true,
  });
}

function brandKitSummary(kit: Record<string, string>): string {
  return BRAND_KIT_FIELDS.flatMap((field) => {
    const value = kit[field.key]?.trim();
    return value ? [`${field.label}: ${value}`] : [];
  }).join('\n');
}

/** One post per topic, and per channel and day. */
function withoutRepeats<Post extends { content: string; dayOffset: number; channel: PlanChannel }>(
  posts: readonly Post[],
  topics: readonly string[]
): Post[] {
  const kept: Post[] = [];
  for (const post of posts) {
    const isRepeat =
      !post.content.trim() ||
      topics.some((topic) => isSameTopic(topic, post.content)) ||
      kept.some(
        (other) =>
          isSameTopic(other.content, post.content) ||
          (other.channel.id === post.channel.id && other.dayOffset === post.dayOffset)
      );
    if (!isRepeat) kept.push(post);
  }
  return kept;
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

async function ensureWeeklyPlanTag(organizationId: string, customerId: string): Promise<string> {
  const existing = await tagRepository.findByName(organizationId, customerId, WEEKLY_PLAN_TAG);
  if (existing) return existing.id;
  const created = await tagRepository.create(organizationId, customerId, {
    name: WEEKLY_PLAN_TAG,
    color: TAG_DEFAULT_COLOR,
  });
  return created.id;
}

function pickIntegration(
  integrations: PlanChannel[],
  platformHint: string | undefined
): PlanChannel {
  if (integrations.length === 0) {
    throw new HttpError(400, 'Connect a channel before generating a weekly plan');
  }
  if (platformHint) {
    const hint = platformHint.toLowerCase();
    const match = integrations.find((row) => {
      const id = row.providerIdentifier.toLowerCase();
      return (
        id.includes(hint) ||
        (hint.includes('instagram') && id.includes('instagram')) ||
        (hint.includes('facebook') && id.includes('facebook')) ||
        (hint.includes('linkedin') && id.includes('linkedin')) ||
        (hint.includes('twitter') && (id.includes('twitter') || id.includes('x-'))) ||
        (hint === 'x' && (id.includes('twitter') || id.includes('x-')))
      );
    });
    if (match) return match;
  }
  return integrations[0];
}

/** Hours that worked best on this channel; empty when there is no history to go by. */
async function loadBestHours(
  organizationId: string,
  customerId: string,
  integrationId: string,
  timeZone: string
): Promise<BestHour[]> {
  try {
    const result = await analyticsService.bestTimes(organizationId, { integrationId, timeZone }, [
      customerId,
    ]);
    return result.suggested;
  } catch (error) {
    console.error(`[weekly-plan] best times failed for channel ${integrationId}`, error);
    return [];
  }
}

/** Id of a generated image in the client's media library, or null when it could not be made. */
async function generatePlanImage(scope: ClientScope, brief: string): Promise<string | null> {
  try {
    const [image] = await aiService.generateImage(scope, {
      prompt: brief,
      orientation: 'square',
      count: 1,
    });
    return image?.id ?? null;
  } catch (error) {
    console.error('[weekly-plan] image generation failed', error);
    return null;
  }
}

/** Sends the finished posts to the client and alerts them once. Returns how many were sent. */
async function sendToClient(
  organizationId: string,
  customerId: string,
  groups: string[]
): Promise<number> {
  if (groups.length === 0) return 0;
  const approvers = await prisma.clientApprover.count({
    where: { organizationId, customerId, disabledAt: null },
  });
  if (approvers === 0) {
    // Nobody could approve them, so they stay in the agency's own review.
    console.warn(`[weekly-plan] client ${customerId} has no active portal login, plan not sent`);
    return 0;
  }

  let sent = 0;
  for (const group of groups) {
    try {
      await approvalService.submitToClient(organizationId, customerId, group);
      sent += 1;
    } catch (error) {
      console.error(`[weekly-plan] could not send group ${group} to the client`, error);
    }
  }
  if (sent > 0) {
    await portalApprovalAlertService
      .notifyClientApprovalNeeded(organizationId, customerId)
      .catch((error) => console.error('[weekly-plan] client alert failed', error));
  }
  return sent;
}

async function loadContext(organizationId: string, customerId: string, timeZone: string) {
  const scope: ClientScope = { organizationId, customerIds: [customerId] };
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - INSIGHT_LOOKBACK_DAYS);

  const [customer, brandKit, channels] = await Promise.all([
    prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: {
        id: true,
        name: true,
        autoSendToClient: true,
        autoPlanImages: true,
        weeklyPlanEnabled: true,
      },
    }),
    brandKitService.get(scope),
    prisma.socialIntegration.findMany({
      where: { ...scopeWhere(scope), deletedAt: null, disabled: false },
      select: { id: true, name: true, providerIdentifier: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  // LinkedIn is planned for the company page, or for the personal profile without one: never both.
  const integrations = preferPages(channels);

  if (!customer) {
    throw new HttpError(404, 'Client not found');
  }
  if (integrations.length === 0) {
    throw new HttpError(400, 'Connect a channel before generating a weekly plan');
  }

  const integrationIds = integrations.map((row) => row.id);

  const [results, insightRows, followerRows] = await Promise.all([
    loadResults(integrations),
    prisma.socialInsightDaily.groupBy({
      by: ['metric'],
      where: {
        integrationId: { in: integrationIds },
        // The numbers a plan needs; the many finer ones would only make the prompt longer.
        metric: { in: [...MAIN_DAILY_METRICS] },
        date: { gte: since },
      },
      _sum: { value: true },
    }),
    // A follower count is a level, not a daily amount: the newest value of each channel counts.
    prisma.socialInsightDaily.findMany({
      where: { integrationId: { in: integrationIds }, metric: 'followers' },
      orderBy: { date: 'desc' },
      distinct: ['integrationId'],
      select: { value: true },
    }),
  ]);

  const insights = [
    ...(followerRows.length
      ? [`followers now: ${followerRows.reduce((sum, row) => sum + Number(row.value), 0)}`]
      : []),
    ...insightRows.map((row) => `${row.metric}: ${row._sum.value ?? 0}`),
  ].join('\n');

  return {
    customer,
    brandKit,
    integrations,
    results: results ?? [],
    facts: [
      `Client: ${customer.name}`,
      `Channels: ${integrations
        .map((row) => {
          const problem = publishProblem(row.providerIdentifier, { content: 'Text', media: [] });
          return `${row.name} (${row.providerIdentifier}${problem ? `; ${problem}` : ''})`;
        })
        .join(', ')}`,
      `Brand kit:\n${brandKitSummary(brandKit) || '(empty)'}`,
      `Recent insights (totals of ${INSIGHT_LOOKBACK_DAYS} days):\n${insights || '(none)'}`,
      `Top recent posts:\n${results ? resultsFact(results, timeZone) : '(none)'}`,
    ].join('\n\n'),
  };
}

export const weeklyPlanService = {
  /**
   * Enqueue generate jobs for every client in the current dashboard scope.
   * Soft-skips (no error) when AI is off or every client already has posts for next week.
   */
  async enqueueForScope(scope: ClientScope) {
    const { organizationId } = scope;
    await planService.assertFeature(organizationId, 'ai');

    const customerIds = await resolveCustomerIds(scope);
    if (customerIds.length === 0) {
      throw new HttpError(400, 'Select a client before generating a weekly plan');
    }

    const { week, timeZone } = await loadPlanWeek(organizationId);
    const jobs: Array<{ customerId: string; jobId: string | undefined }> = [];
    let reason: string | null = null;

    for (const customerId of customerIds) {
      const active = await loadActiveTheme(organizationId, customerId, week);
      const skip = await skipReason(organizationId, customerId, week, timeZone, active);
      if (skip) {
        reason = skip;
        continue;
      }
      const job = await enqueueGenerate({ organizationId, customerId });
      jobs.push({ customerId, jobId: job.id });
    }

    if (jobs.length === 0) {
      return {
        queued: 0,
        skipped: true as const,
        reason:
          customerIds.length > 1
            ? 'Every client already has a plan or enough posts for next week, or has no AI set up.'
            : (reason ?? 'Nothing to plan'),
        jobs,
      };
    }
    return { queued: jobs.length, skipped: false as const, jobs };
  },

  /** Worker: enqueue one generate job for every client with channels and the weekly plan on. */
  async sweep(): Promise<{ queued: number }> {
    const channels = await prisma.socialIntegration.findMany({
      where: {
        deletedAt: null,
        disabled: false,
        customerId: { not: null },
        customer: { deletedAt: null, weeklyPlanEnabled: true },
      },
      select: { organizationId: true, customerId: true },
      distinct: ['organizationId', 'customerId'],
    });

    let queued = 0;
    for (const { organizationId, customerId } of channels) {
      if (!customerId) continue;
      try {
        await planService.assertFeature(organizationId, 'ai');
        const scope: ClientScope = { organizationId, customerIds: [customerId] };
        if (!(await aiSettingsService.isTextConfigured(scope))) continue;
      } catch {
        continue; // plan without AI, or a stored key that cannot be read
      }
      await enqueueGenerate({ organizationId, customerId });
      queued += 1;
    }
    return { queued };
  },

  /**
   * Worker entry: AI writes posts for the gaps in next week as drafts tagged "Weekly plan" at
   * INTERNAL approval. Days on which a channel already has a post are left alone.
   * With `autoSendToClient` on, the ones that can be published as they are go on to the client.
   *
   * The posts follow the campaign theme of the month, if there is one in use. With `run` it drafts
   * one week of that theme's month instead: only the open days of the month, tagged with the theme,
   * and never sent to the client.
   */
  async generateForClient(data: WeeklyPlanJobData, run?: CampaignRun) {
    const { organizationId, customerId } = data;
    await planService.assertFeature(organizationId, 'ai');

    const { week, timeZone } = run
      ? { week: run.week.week, timeZone: run.timeZone }
      : await loadPlanWeek(organizationId);
    const active = run ? null : await loadActiveTheme(organizationId, customerId, week);
    const theme = run?.theme ?? active?.theme ?? null;
    const findSkip = () =>
      run
        ? campaignSkipReason(organizationId, customerId, run)
        : skipReason(organizationId, customerId, week, timeZone, active);
    const skip = await findSkip();
    if (skip) {
      return { created: 0, skipped: true as const, reason: skip };
    }
    const days = run ? (openWeek(run)?.days ?? run.week.days) : WHOLE_WEEK;

    const scope: ClientScope = { organizationId, customerIds: [customerId] };
    const { customer, integrations, facts, results } = await loadContext(
      organizationId,
      customerId,
      timeZone
    );
    const feedback = await loadFeedback(organizationId, customerId);
    const history: PlanHistory = { results, ...feedback };
    const newRules =
      !run && customer.weeklyPlanEnabled
        ? await learnWritingRules(organizationId, customerId, feedback)
        : 0;
    const edits = editsFact(history.edits);
    const rejections = rejectionsFact(history.rejections, timeZone);

    const planned = await loadWeekPosts(organizationId, customerId, week, timeZone);
    const published = await loadPublishedCaptions(
      organizationId,
      customerId,
      integrations.map((row) => row.id)
    );
    const preferences = await writingRulesService.promptLines(scope);
    const pickedIdeas = await loadIdeaLines({ organizationId, customerId });
    const target = run
      ? weekTarget(days, takenDays(planned, days))
      : { min: POSTS_PER_WEEK_MIN, max: Math.min(POSTS_PER_WEEK_MAX, freeDays(planned)) };
    const makeImages = customer.autoPlanImages && (await aiService.status(scope)).imageConfigured;
    const usedTopics = theme
      ? await loadUsedTopics(
          organizationId,
          customerId,
          integrations.map((row) => row.id),
          monthRange(theme.month, timeZone),
          week
        )
      : [];

    let plan: z.infer<typeof WeeklyPlanFormat>;
    try {
      plan = await askClaude({
        scope,
        feature: 'weekly-plan',
        schema: run ? CampaignWeekFormat : WeeklyPlanFormat,
        task: [
          `Write a ${target.min}–${target.max} post content calendar for ${run ? `the week of ${weekLabel(week)}` : 'the next week'} for this client.`,
          ...(run && (days.from > 0 || days.to < 6)
            ? [
                `Only plan posts on dayOffset ${days.from} to ${days.to}; the other days are closed.`,
              ]
            : []),
          'Each post needs dayOffset 0–6 (Mon–Sun), plain-text content (no markdown), and an optional platformHint (instagram, facebook, linkedin, x).',
          'For a channel that needs an image or video, also write mediaBrief: 1–3 sentences on what the picture shows, without text in the picture. Never mention the brief in the content.',
          'Vary themes: one awareness, one product/value, one engagement/community. Match brand kit tone. Do not invent offers or metrics.',
          'Posts already in the calendar stay as they are. Never plan a post for a channel on a dayOffset where that channel already has one, and do not repeat the topics of those posts.',
          'Do not repeat the topics or the wording of the last published captions.',
          'Occasions are optional themes: use one only when it suits the brand, on its day or just before it. Never state the date of an occasion marked (approx.).',
          ...learningRules(history),
          ...(pickedIdeas.length
            ? ['Build one or two posts on the ideas the team picked from its research, when they fit.']
            : []),
          'Use only the facts in the input.',
          ...preferences,
          ...(theme ? campaignTask(theme, { formats: !makeImages }) : []),
        ].join('\n'),
        input: [
          facts,
          ...(theme
            ? [
                campaignFact(theme),
                `Topics that are already used this month or in the last 30 days:\n${topicsFact(usedTopics) || '(none)'}`,
              ]
            : []),
          `Posts already in the calendar for that week:\n${weekPostsFact(week, planned) || '(none)'}`,
          `Occasions in that week:\n${weekOccasionsFact(week) || '(none)'}`,
          ...(pickedIdeas.length
            ? [`Ideas the team picked from its research:\n${pickedIdeas.map((idea) => `- ${idea}`).join('\n')}`]
            : []),
          `Last published captions:\n${published.map((text, index) => `${index + 1}. ${text}`).join('\n') || '(none)'}`,
          ...(edits ? [`Changes people made to earlier plan posts:\n${edits}`] : []),
          ...(rejections ? [`Why earlier posts were rejected:\n${rejections}`] : []),
        ].join('\n\n'),
        effort: 'medium',
      });
    } catch (error) {
      console.error(`[weekly-plan] AI failed for ${customer.name}`, error);
      if (error instanceof HttpError && error.status < 500) {
        // The next week would end the same way, so a campaign stops here.
        return { created: 0, skipped: true as const, reason: error.message, stop: true as const };
      }
      throw error; // Outage: let the queue try again, or the week has no plan and nobody knows.
    }

    // The AI call takes a while; another run or a person may have added posts in the meantime.
    if (run && !(await run.isCurrent())) {
      return { created: 0, skipped: true as const, reason: 'The theme was ended.' };
    }
    const lateSkip = run ? await findSkip() : null;
    if (lateSkip) {
      return { created: 0, skipped: true as const, reason: lateSkip };
    }
    if (!run && (await planExists(organizationId, customerId, week))) {
      return { created: 0, skipped: true as const, reason: 'This week already has a plan.' };
    }
    const taken = await loadWeekPosts(organizationId, customerId, week, timeZone);
    const busy = run ? null : busyWeekReason(week, taken);
    if (busy) {
      return { created: 0, skipped: true as const, reason: busy };
    }
    const openDays = run ? openWeek(run)?.days : WHOLE_WEEK;
    const placed = plan.posts
      .map((item) => ({ ...item, channel: pickIntegration(integrations, item.platformHint) }))
      .filter((item) => !isDayTaken(taken, item.channel.id, item.dayOffset))
      .filter((item) => openDays !== undefined && inRange(openDays, item.dayOffset));
    const items = theme
      ? withoutRepeats(placed, [
          ...usedTopics,
          ...taken.map((post) => post.text),
          ...published,
        ]).slice(0, target.max)
      : placed;
    if (items.length === 0) {
      return {
        created: 0,
        skipped: true as const,
        reason: theme
          ? `The AI had no new topics for the open days of the week of ${weekLabel(week)}.`
          : 'Every new post fell on a day that already has one, so nothing was added.',
      };
    }

    const tagIds = [
      ...(run ? [] : [await ensureWeeklyPlanTag(organizationId, customerId)]),
      ...(theme ? [await ensureThemeTag(organizationId, customerId, theme)] : []),
    ];
    // Prices, dates and offers may only come from these; anything else puts the draft on hold.
    const known = theme
      ? [
          theme.focus,
          optionText({ ...theme, angles: [{ monday: '', angle: theme.angle }] }),
          theme.launchDate ? longDay(theme.launchDate) : '',
          await brandKitText(scope),
          weekOccasionsFact(week),
        ].join('\n')
      : '';
    const channels = new Map<string, { bestHours: BestHour[]; taken: Set<number> }>();
    const groups: string[] = [];
    const ready: string[] = [];
    let needMedia = 0;
    let failure: unknown = null;

    for (const item of items) {
      // One bad post must not fail the job: a retry would find the others and stop there.
      try {
        const { channel } = item;
        const content = theme ? holdUnknownFacts(item.content, known) : item.content.trim();
        const brief = item.mediaBrief?.trim() || null;

        let slots = channels.get(channel.id);
        if (!slots) {
          slots = {
            bestHours: await loadBestHours(organizationId, customerId, channel.id, timeZone),
            taken: new Set(),
          };
          channels.set(channel.id, slots);
        }
        const publishDate = planSlot({ week, dayOffset: item.dayOffset, timeZone, ...slots });

        const provider = channel.providerIdentifier;
        let canPublish = publishProblem(provider, { content, media: [] }) === null;
        let imageId: string | null = null;
        if (
          !canPublish &&
          makeImages &&
          publishProblem(provider, { content, media: [AI_IMAGE] }) === null
        ) {
          imageId = await generatePlanImage(scope, brief ?? content);
          canPublish = imageId !== null;
        }

        const { group } = await postService.create(
          scope,
          {
            type: 'draft',
            date: publishDate.toISOString(),
            tagIds,
            posts: [
              {
                integrationId: channel.id,
                values: [{ content, mediaIds: imageId ? [imageId] : [], delay: 0 }],
              },
            ],
          },
          'AI'
        );
        groups.push(group);

        await prisma.socialPost.updateMany({
          where: { organizationId, group, deletedAt: null },
          // `description` is never published; it keeps the brief for whoever makes the media.
          data: { approvalStep: 'INTERNAL', ...(canPublish ? {} : { description: brief }) },
        });
        if (!canPublish) needMedia += 1;
        else if (!isOnHold(content)) ready.push(group);
      } catch (error) {
        failure = error;
        console.error(`[weekly-plan] could not create a post for ${customer.name}`, error);
      }
    }
    if (groups.length === 0) {
      throw failure ?? new Error('The weekly plan has no posts');
    }

    const learned = learnedFrom(history);
    if (run) {
      // A month of drafts always waits for the team, also when the weekly plan skips its review.
      return { created: groups.length, skipped: false as const, groups, needMedia, learned };
    }
    const sentToClient = customer.autoSendToClient
      ? await sendToClient(organizationId, customerId, ready)
      : 0;
    await notificationService
      .planReady(organizationId, {
        customerId,
        customerName: customer.name,
        created: groups.length,
        needMedia,
        sentToClient,
        ...(learned ? { learned } : {}),
        ...(newRules > 0 ? { newRules } : {}),
      })
      .catch((error) => console.error('[weekly-plan] plan_ready notify failed', error));

    return {
      created: groups.length,
      skipped: false as const,
      groups,
      needMedia,
      sentToClient,
      learned,
      customerId,
      weekStart: week.start.toISOString(),
    };
  },
};
