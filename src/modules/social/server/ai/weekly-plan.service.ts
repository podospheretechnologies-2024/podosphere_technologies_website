import 'server-only';
import { z } from 'zod';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { type ClientScope, scopeWhere } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { BRAND_KIT_FIELDS } from '../../config/brand-kit';
import { publishProblem, type PublishRuleMedia } from '../../config/publish-rules';
import { TAG_DEFAULT_COLOR } from '../../config/settings';
import { analyticsService } from '../analytics/analytics.service';
import { approvalService } from '../approvals/approval.service';
import { planService } from '../billing/plan.service';
import { notificationService } from '../notifications/notification.service';
import { portalApprovalAlertService } from '../portal/portal-approval-alert.service';
import { postService } from '../posts/post.service';
import { tagRepository } from '../tags/tag.repository';
import { aiService } from './ai.service';
import { aiSettingsService } from './ai-settings.service';
import { askClaude } from './claude.client';
import { brandKitService } from './brand-kit.service';
import {
  busyWeekReason,
  freeDays,
  isDayTaken,
  loadPublishedCaptions,
  loadWeekPosts,
  weekLabel,
  weekOccasionsFact,
  weekPostsFact,
} from './weekly-plan.context';
import {
  AI_WEEKLY_PLAN_JOB,
  getWeeklyPlanQueue,
  type WeeklyPlanJobData,
} from './weekly-plan.queue';
import { nextPlanWeek, planSlot, type BestHour, type PlanWeek } from './weekly-plan.schedule';

const WEEKLY_PLAN_TAG = 'Weekly plan';
const TOP_POSTS_LIMIT = 8;
const INSIGHT_LOOKBACK_DAYS = 28;
const POSTS_PER_WEEK_MIN = 3;
const POSTS_PER_WEEK_MAX = 7;
/** What `aiService.generateImage` saves; used to ask whether one image would be enough. */
const AI_IMAGE: PublishRuleMedia = { type: 'image', format: 'post', mimeType: 'image/png' };

const WeeklyPlanFormat = z.object({
  posts: z
    .array(
      z.object({
        dayOffset: z.number().int().min(0).max(6),
        content: z.string().min(1),
        platformHint: z.string().optional(),
        /** What the image should show; empty for a text-only post. */
        mediaBrief: z.string().optional(),
      })
    )
    .min(POSTS_PER_WEEK_MIN)
    .max(POSTS_PER_WEEK_MAX),
});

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

/** Why no plan should be made for this client now, in words for the button. */
async function skipReason(
  organizationId: string,
  customerId: string,
  week: PlanWeek,
  timeZone: string
): Promise<string | null> {
  if (!(await aiSettingsService.isTextConfigured({ organizationId, customerIds: [customerId] }))) {
    return 'AI is not set up. Add an AI provider key for this client on the AI assistant page.';
  }
  if (await planExists(organizationId, customerId, week)) {
    return `The week of ${weekLabel(week)} already has a plan. Delete those posts first to make a new one.`;
  }
  return busyWeekReason(week, await loadWeekPosts(organizationId, customerId, week, timeZone));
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

/** Reactions per 100 people reached, from the saved numbers; "n/a" when the reach is not known. */
function engagementText(post: {
  engagementRate: unknown;
  engagement: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  reach: number | null;
}): string {
  if (post.engagementRate != null) return `${Number(post.engagementRate)}%`;
  if (!post.reach) return 'n/a';
  const known = [post.likes, post.comments, post.shares, post.saves].filter((n) => n != null);
  if (post.engagement == null && known.length === 0) return 'n/a';
  const total = post.engagement ?? known.reduce((sum, n) => sum + n, 0);
  return `${((total / post.reach) * 100).toFixed(1)}%`;
}

async function loadContext(organizationId: string, customerId: string) {
  const scope: ClientScope = { organizationId, customerIds: [customerId] };
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - INSIGHT_LOOKBACK_DAYS);

  const [customer, brandKit, integrations] = await Promise.all([
    prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { id: true, name: true, autoSendToClient: true, autoPlanImages: true },
    }),
    brandKitService.get(scope),
    prisma.socialIntegration.findMany({
      where: { ...scopeWhere(scope), deletedAt: null, disabled: false },
      select: { id: true, name: true, providerIdentifier: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  if (!customer) {
    throw new HttpError(404, 'Client not found');
  }
  if (integrations.length === 0) {
    throw new HttpError(400, 'Connect a channel before generating a weekly plan');
  }

  const integrationIds = integrations.map((row) => row.id);

  const [topPosts, insightRows, followerRows] = await Promise.all([
    prisma.socialExternalPost.findMany({
      where: {
        integrationId: { in: integrationIds },
        publishedAt: { gte: since },
      },
      orderBy: [{ engagementRate: 'desc' }, { reach: 'desc' }, { likes: 'desc' }],
      take: TOP_POSTS_LIMIT,
      select: {
        caption: true,
        likes: true,
        comments: true,
        reach: true,
        impressions: true,
        shares: true,
        saves: true,
        engagement: true,
        engagementRate: true,
        publishedAt: true,
        type: true,
      },
    }),
    prisma.socialInsightDaily.groupBy({
      by: ['metric'],
      where: {
        integrationId: { in: integrationIds },
        metric: { not: 'followers' },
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

  const postsBlock = topPosts
    .map((post, index) => {
      const caption = (post.caption ?? '').trim().slice(0, 280) || '(no caption)';
      return [
        `${index + 1}. ${post.type} · ${post.publishedAt.toISOString().slice(0, 10)}`,
        `   likes=${post.likes ?? 0} comments=${post.comments ?? 0} reach=${post.reach ?? 0} eng=${engagementText(post)}`,
        `   ${caption}`,
      ].join('\n');
    })
    .join('\n\n');

  return {
    customer,
    brandKit,
    integrations,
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
      `Top recent posts:\n${postsBlock || '(none)'}`,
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
      const skip = await skipReason(organizationId, customerId, week, timeZone);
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
   */
  async generateForClient(data: WeeklyPlanJobData) {
    const { organizationId, customerId } = data;
    await planService.assertFeature(organizationId, 'ai');

    const { week, timeZone } = await loadPlanWeek(organizationId);
    const skip = await skipReason(organizationId, customerId, week, timeZone);
    if (skip) {
      return { created: 0, skipped: true as const, reason: skip };
    }

    const scope: ClientScope = { organizationId, customerIds: [customerId] };
    const { customer, integrations, facts } = await loadContext(organizationId, customerId);

    const planned = await loadWeekPosts(organizationId, customerId, week, timeZone);
    const published = await loadPublishedCaptions(
      organizationId,
      customerId,
      integrations.map((row) => row.id)
    );
    const maxPosts = Math.min(POSTS_PER_WEEK_MAX, freeDays(planned));

    let plan: z.infer<typeof WeeklyPlanFormat>;
    try {
      plan = await askClaude({
        scope,
        feature: 'weekly-plan',
        schema: WeeklyPlanFormat,
        task: [
          `Write a ${POSTS_PER_WEEK_MIN}–${maxPosts} post content calendar for the next week for this client.`,
          'Each post needs dayOffset 0–6 (Mon–Sun), plain-text content (no markdown), and an optional platformHint (instagram, facebook, linkedin, x).',
          'For a channel that needs an image or video, also write mediaBrief: 1–3 sentences on what the picture shows, without text in the picture. Never mention the brief in the content.',
          'Vary themes: one awareness, one product/value, one engagement/community. Match brand kit tone. Do not invent offers or metrics.',
          'Posts already in the calendar stay as they are. Never plan a post for a channel on a dayOffset where that channel already has one, and do not repeat the topics of those posts.',
          'Do not repeat the topics or the wording of the last published captions.',
          'Occasions are optional themes: use one only when it suits the brand, on its day or just before it. Never state the date of an occasion marked (approx.).',
          'Use only the facts in the input.',
        ].join('\n'),
        input: [
          facts,
          `Posts already in the calendar for that week:\n${weekPostsFact(week, planned) || '(none)'}`,
          `Occasions in that week:\n${weekOccasionsFact(week) || '(none)'}`,
          `Last published captions:\n${published.map((text, index) => `${index + 1}. ${text}`).join('\n') || '(none)'}`,
        ].join('\n\n'),
        effort: 'medium',
      });
    } catch (error) {
      console.error(`[weekly-plan] AI failed for ${customer.name}`, error);
      if (error instanceof HttpError && error.status < 500) {
        return { created: 0, skipped: true as const, reason: error.message };
      }
      throw error; // Outage: let the queue try again, or the week has no plan and nobody knows.
    }

    // The AI call takes a while; another run or a person may have added posts in the meantime.
    if (await planExists(organizationId, customerId, week)) {
      return { created: 0, skipped: true as const, reason: 'This week already has a plan.' };
    }
    const taken = await loadWeekPosts(organizationId, customerId, week, timeZone);
    const busy = busyWeekReason(week, taken);
    if (busy) {
      return { created: 0, skipped: true as const, reason: busy };
    }
    const items = plan.posts
      .map((item) => ({ ...item, channel: pickIntegration(integrations, item.platformHint) }))
      .filter((item) => !isDayTaken(taken, item.channel.id, item.dayOffset));
    if (items.length === 0) {
      return {
        created: 0,
        skipped: true as const,
        reason: 'Every new post fell on a day that already has one, so nothing was added.',
      };
    }

    const tagId = await ensureWeeklyPlanTag(organizationId, customerId);
    const makeImages = customer.autoPlanImages && (await aiService.status(scope)).imageConfigured;
    const channels = new Map<string, { bestHours: BestHour[]; taken: Set<number> }>();
    const groups: string[] = [];
    const ready: string[] = [];
    let failure: unknown = null;

    for (const item of items) {
      // One bad post must not fail the job: a retry would find the others and stop there.
      try {
        const { channel } = item;
        const content = item.content.trim();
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
            tagIds: [tagId],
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
        if (canPublish) ready.push(group);
      } catch (error) {
        failure = error;
        console.error(`[weekly-plan] could not create a post for ${customer.name}`, error);
      }
    }
    if (groups.length === 0) {
      throw failure ?? new Error('The weekly plan has no posts');
    }

    const sentToClient = customer.autoSendToClient
      ? await sendToClient(organizationId, customerId, ready)
      : 0;
    const needMedia = groups.length - ready.length;
    await notificationService
      .planReady(organizationId, {
        customerName: customer.name,
        created: groups.length,
        needMedia,
        sentToClient,
      })
      .catch((error) => console.error('[weekly-plan] plan_ready notify failed', error));

    return {
      created: groups.length,
      skipped: false as const,
      groups,
      needMedia,
      sentToClient,
      customerId,
      weekStart: week.start.toISOString(),
    };
  },
};
