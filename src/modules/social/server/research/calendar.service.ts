import 'server-only';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/shared/lib/prisma';
import { fromLocal } from '@/shared/lib/zoned-time';
import { logAudit } from '@/shared/server/audit.service';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { PLAN_FORMAT_LABELS } from '../../config/research';
import type { CalendarOverview, CalendarPlan, PlanPost } from '../../types/research';
import { captionWithTags } from '../ai-team/make.prompt';
import { loadIdeaLines, loadLastReport } from '../ai-team/research.store';
import {
  asJson,
  CALENDAR_SUBJECT,
  loadActiveJobs,
  replaceJob,
  startJobs,
  toJobInfo,
  type TeamTenant,
} from '../ai-team/team-jobs';
import { loadTeamClient } from '../ai-team/team.service';
import { aiSettingsService } from '../ai/ai-settings.service';
import { parseDay } from '../ai/campaign-theme.weeks';
import { postingMinute, type BestHour } from '../ai/weekly-plan.schedule';
import { analyticsService } from '../analytics/analytics.service';
import { planService } from '../billing/plan.service';
import { postService } from '../posts/post.service';
import { addDays, weekdayOf } from './calendar.days';
import { holdGaps } from './calendar.prompt';
import { loadTakenDays, loadThemes, loadWindows, NO_FREE_DAY, tomorrowIn } from './calendar.run';
import type { CalendarDraftsBody, CalendarEditBody, CalendarStartBody } from './calendar.schema';
import { countOwnPosts, countReels, OWN_POSTS_LABEL } from './report.load';

/** A saving that takes this long has lost its server. */
const STALE_SAVE_MS = 10 * 60 * 1000;
const SAVE_ATTEMPTS = 8;
/** How far ahead a plan may start, in days. */
const FARTHEST_START = 120;
/** Gap between two posts that would go out on one channel at the same time. */
const SAME_SLOT_MINUTES = 120;
const DAY_MINUTES = 24 * 60;
/** The full hours that are reached in such steps; midnight is not one of them. */
const SLOTS_A_DAY = 23;

/**
 * `savingSince`: somebody is making a draft of it right now. `savingGroup`: the group of that draft,
 * written down first, so that one whose server stopped halfway is found again. Never sent to the
 * browser.
 */
type StoredPost = PlanPost & { savingSince?: string; savingGroup?: string };
type StoredPlan = Omit<CalendarPlan, 'posts'> & { posts: StoredPost[] };

function withoutClaim(post: StoredPost): PlanPost {
  const plain = { ...post };
  delete plain.savingSince;
  delete plain.savingGroup;
  return plain;
}

const isSaving = (post: StoredPost, now = Date.now()) =>
  post.savingSince !== undefined && Date.parse(post.savingSince) > now - STALE_SAVE_MS;

/** The newest plan that was finished; one that still runs or failed does not take it away. */
function loadLastPlan({ organizationId, customerId }: TeamTenant) {
  return prisma.socialAiTeamJob.findFirst({
    where: {
      organizationId,
      customerId,
      kind: 'CALENDAR',
      status: { in: ['READY', 'ACCEPTED'] },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, createdAt: true, updatedAt: true, output: true },
  });
}

/**
 * Changes posts of the plan on screen. Written only over the version that was read, and tried again
 * with the new one when somebody else was faster. `change` returns null for "nothing to write".
 */
async function changePlan(
  { organizationId, customerId }: TeamTenant,
  change: (posts: StoredPost[]) => StoredPost[] | null
): Promise<void> {
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
    const job = await loadLastPlan({ organizationId, customerId });
    const plan = job?.output as unknown as StoredPlan | null | undefined;
    if (!job || !plan) throw new HttpError(404, 'There is no plan yet');
    const posts = change(plan.posts);
    if (!posts) return;
    const { count } = await prisma.socialAiTeamJob.updateMany({
      where: { id: job.id, organizationId, customerId, updatedAt: job.updatedAt },
      data: {
        output: asJson({ ...plan, posts }),
        // Later in any case, so that two writes within a millisecond cannot pass as one version.
        updatedAt: new Date(Math.max(Date.now(), job.updatedAt.getTime() + 1)),
      },
    });
    if (count > 0) return;
  }
  throw new HttpError(409, 'Someone changed the plan at the same time. Try again.');
}

const PLAN_IS_GONE = 'There is a new plan. Load the page again.';
const IS_DRAFT = 'This post is a draft already. Change it in the calendar.';

/** A post with the group that its draft gets. */
type ClaimedPost = PlanPost & { savingGroup: string };

/** Marks the posts as being saved, so that of two people who press at once only one goes on. */
async function claimPosts(tenant: TeamTenant, ids: readonly string[]): Promise<ClaimedPost[]> {
  let claimed: ClaimedPost[] = [];
  const now = new Date();
  await changePlan(tenant, (posts) => {
    if (ids.some((id) => !posts.some((post) => post.id === id))) {
      throw new HttpError(409, PLAN_IS_GONE);
    }
    claimed = posts
      .filter((post) => ids.includes(post.id) && !post.draftGroup && !isSaving(post, now.getTime()))
      .map((post) => ({ ...post, savingGroup: post.savingGroup ?? randomUUID() }));
    if (claimed.length === 0) return null;
    const own = new Map(claimed.map((post) => [post.id, post]));
    return posts.map((post) => {
      const mine = own.get(post.id);
      return mine ? { ...mine, savingSince: now.toISOString() } : post;
    });
  });
  return claimed;
}

async function endClaim(tenant: TeamTenant, id: string, group: string): Promise<void> {
  await changePlan(tenant, (posts) =>
    posts.map((post) => (post.id === id ? { ...withoutClaim(post), draftGroup: group } : post))
  );
}

/** The post can be tried again at once. Its group stays: the draft may have been saved after all. */
async function releaseClaim(tenant: TeamTenant, id: string): Promise<void> {
  await changePlan(tenant, (posts) =>
    posts.map((post) =>
      post.id === id ? { ...withoutClaim(post), savingGroup: post.savingGroup } : post
    )
  );
}

async function draftIsThere(
  { organizationId, customerId }: TeamTenant,
  group: string
): Promise<boolean> {
  const where = { organizationId, customerId, group, deletedAt: null };
  return (await prisma.socialPost.count({ where })) > 0;
}

async function loadBestHours(
  { organizationId, customerId }: TeamTenant,
  integrationId: string,
  timeZone: string
): Promise<BestHour[]> {
  try {
    const { suggested } = await analyticsService.bestTimes(
      organizationId,
      { integrationId, timeZone },
      [customerId]
    );
    return suggested;
  } catch (error) {
    console.error(`[research] best times failed for channel ${integrationId}`, error);
    return []; // The usual hour is used.
  }
}

/** For whoever makes the media; it starts with the format, which the maker looks for. */
const briefOf = ({ format, hook, brief }: PlanPost) =>
  [`${PLAN_FORMAT_LABELS[format]}. ${hook ? `Opens with: ${hook}` : ''}`.trim(), brief]
    .filter(Boolean)
    .join('\n');

export const calendarService = {
  async overview(scope: ClientScope): Promise<CalendarOverview> {
    const client = await loadTeamClient(scope);
    const { timeZone } = client;
    const startDay = tomorrowIn(timeZone);
    const [jobs, last, aiReady, posts, reels, report, ideas, themes] = await Promise.all([
      loadActiveJobs(client, 'CALENDAR', [CALENDAR_SUBJECT]),
      loadLastPlan(client),
      aiSettingsService.isTextConfigured(client.scope).catch(() => false),
      countOwnPosts(client),
      countReels(client),
      loadLastReport(client),
      loadIdeaLines(client),
      loadThemes(client, { from: startDay, to: addDays(startDay, 27), timeZone }),
    ]);
    const job = jobs.get(CALENDAR_SUBJECT);
    const plan = last?.output as unknown as StoredPlan | null | undefined;
    const days = plan?.posts.map((post) => post.day).sort() ?? [];
    const busy =
      plan && days.length > 0
        ? await loadTakenDays(
            client,
            { from: days[0], to: days[days.length - 1], timeZone },
            plan.posts.flatMap((post) => post.draftGroup ?? [])
          )
        : new Set<string>();
    return {
      willRead: [
        { label: 'Report', count: report ? 1 : 0 },
        { label: 'Ideas you ticked', count: ideas.length },
        { label: OWN_POSTS_LABEL, count: posts },
        { label: 'Reels taken apart', count: reels },
      ],
      startDay,
      themes: [...new Set(themes.map(({ theme }) => theme.title))],
      busyDays: [...new Set(days)].filter((day) => busy.has(day)),
      job: job ? toJobInfo(job, { outdated: false, aiReady }) : null,
      result: plan ? { ...plan, posts: plan.posts.map(withoutClaim) } : null,
      madeAt: last?.createdAt.toISOString() ?? null,
    };
  },

  /** Costs AI credit, so only a press of the button comes here. */
  async start(scope: ClientScope, body: CalendarStartBody, userId: string): Promise<void> {
    const client = await loadTeamClient(scope);
    await planService.assertFeature(client.organizationId, 'ai');
    const { from, weeks, perWeek, wish } = body;
    const earliest = tomorrowIn(client.timeZone);
    if (from < earliest) throw new HttpError(400, 'Pick a start day from tomorrow on.');
    if (from > addDays(earliest, FARTHEST_START)) {
      throw new HttpError(400, 'Pick a start day in the next four months.');
    }
    const windows = await loadWindows(client, { from, weeks, perWeek }, client.timeZone);
    if (windows.every((window) => window.posts === 0)) throw new HttpError(409, NO_FREE_DAY);
    const id = await replaceJob(
      client,
      {
        kind: 'CALENDAR',
        subject: CALENDAR_SUBJECT,
        request: { from, weeks, perWeek, wish: wish || null },
      },
      userId
    );
    if (!id) throw new HttpError(409, 'The plan is still being made.');
    await startJobs([id], { isLong: true });
  },

  /** A person's own changes to one post of the plan. Nothing in the calendar changes. */
  async edit(scope: ClientScope, body: CalendarEditBody): Promise<void> {
    const client = await loadTeamClient(scope);
    if (body.day < tomorrowIn(client.timeZone)) {
      throw new HttpError(400, 'Pick a day from tomorrow on.');
    }
    const { day, caption, brief, was } = body;
    const plan = (await loadLastPlan(client))?.output as unknown as StoredPlan | null | undefined;
    // Its draft was saved, but the server stopped before that was written here.
    const lost = plan?.posts.find((item) => item.id === body.id)?.savingGroup;
    if (lost && (await draftIsThere(client, lost))) throw new HttpError(409, IS_DRAFT);
    await changePlan(client, (posts) => {
      const post = posts.find((item) => item.id === body.id);
      if (!post) throw new HttpError(409, PLAN_IS_GONE);
      if (post.draftGroup || isSaving(post)) throw new HttpError(409, IS_DRAFT);
      if (was && (['day', 'caption', 'brief'] as const).some((key) => was[key] !== post[key])) {
        throw new HttpError(409, 'Someone changed this post in the meantime. Look at it again.');
      }
      return posts
        .map((item) => (item.id === body.id ? { ...item, day, caption, brief } : item))
        .sort((a, b) => a.day.localeCompare(b.day));
    });
  },

  /**
   * Puts the ticked posts into the calendar as drafts for the team's own review. Nothing is
   * scheduled, and the client does not see them.
   */
  async makeDrafts(
    scope: ClientScope,
    { ids, integrationIds }: CalendarDraftsBody
  ): Promise<{ made: number; skipped: string[] }> {
    const client = await loadTeamClient(scope);
    const { organizationId, customerId, timeZone } = client;
    const channelIds = [...new Set(integrationIds)];
    const channels = await prisma.socialIntegration.findMany({
      where: { id: { in: channelIds }, organizationId, customerId, deletedAt: null },
      select: { id: true },
    });
    if (channels.length !== channelIds.length) {
      throw new HttpError(400, 'Pick channels of this client only.');
    }
    const claimed = await claimPosts(client, [...new Set(ids)]);
    if (claimed.length === 0) {
      throw new HttpError(409, 'These posts are in the calendar already. Look there.');
    }

    const skipped: string[] = [];
    let made = 0;
    const earliest = tomorrowIn(timeZone);
    let timing: { bestHours: BestHour[]; taken: Set<number> };
    try {
      const days = claimed.map((post) => post.day).sort();
      const [bestHours, planned] = await Promise.all([
        loadBestHours(client, channelIds[0], timeZone),
        prisma.socialPost.findMany({
          where: {
            organizationId,
            customerId,
            integrationId: { in: channelIds },
            deletedAt: null,
            parentPostId: null,
            publishDate: {
              gte: fromLocal(parseDay(days[0]), 0, timeZone),
              lt: fromLocal(parseDay(addDays(days[days.length - 1], 1)), 0, timeZone),
            },
          },
          select: { publishDate: true },
        }),
      ]);
      timing = { bestHours, taken: new Set(planned.map((row) => row.publishDate.getTime())) };
    } catch (error) {
      for (const post of claimed) await releaseClaim(client, post.id);
      throw error;
    }

    for (const post of claimed) {
      if (post.day < earliest) {
        skipped.push(`${post.title}: its day is over. Pick a new day first.`);
        await releaseClaim(client, post.id);
        continue;
      }
      let group = post.savingGroup;
      try {
        // There already when the server stopped halfway at an earlier press.
        const isThere = await draftIsThere(client, group);
        if (!isThere) {
          ({ group } = await postService.create(
            scope,
            {
              type: 'draft',
              date: slotOf(post.day, timing, timeZone).toISOString(),
              tagIds: [],
              posts: channelIds.map((integrationId) => ({
                integrationId,
                values: [
                  {
                    // A person may have left a gap open; such a draft cannot go out.
                    content: holdGaps(captionWithTags(post)),
                    mediaIds: [],
                    delay: 0,
                  },
                ],
              })),
            },
            'AI',
            group
          ));
        }
        await prisma.socialPost.updateMany({
          where: {
            organizationId,
            customerId,
            group,
            deletedAt: null,
            // Somebody may have gone on with it in the calendar since.
            ...(isThere ? { state: 'DRAFT' as const, approvalStep: null } : {}),
          },
          // `description` is never published; it tells whoever makes the media what to make.
          data: { approvalStep: 'INTERNAL', description: briefOf(post) },
        });
      } catch (error) {
        await releaseClaim(client, post.id);
        if (!(error instanceof HttpError)) console.error('[research] draft not made', error);
        skipped.push(
          `${post.title}: ${error instanceof HttpError ? error.message : 'it could not be saved. Try again.'}`
        );
        continue;
      }
      made += 1;
      await endClaim(client, post.id, group).catch((error) =>
        console.error(`[research] draft ${group} is not marked in the plan`, error)
      );
      await logAudit({
        action: 'research.make_draft',
        targetType: 'post_group',
        targetId: group,
        metadata: { customerId, title: post.title, day: post.day, format: post.format },
      });
    }
    return { made, skipped };
  },
};

/** The best hour of the first channel on that day; never the same minute as another post. */
function slotOf(
  day: string,
  { bestHours, taken }: { bestHours: BestHour[]; taken: Set<number> },
  timeZone: string
): Date {
  const best = postingMinute(weekdayOf(day), bestHours);
  const slotAt = (minute: number) => fromLocal(parseDay(day), minute, timeZone);
  let minute = best;
  for (let tries = 1; tries < SLOTS_A_DAY && taken.has(slotAt(minute).getTime()); tries += 1) {
    minute += SAME_SLOT_MINUTES;
    // Late in the evening it goes round to a free hour earlier on the same day.
    if (minute >= DAY_MINUTES) minute = (minute % DAY_MINUTES) + 60;
  }
  // Every one of them is taken: the next free minute after the best hour.
  for (let later = 1; later < DAY_MINUTES && taken.has(slotAt(minute).getTime()); later += 1) {
    minute = (best + later) % DAY_MINUTES;
  }
  const slot = slotAt(minute);
  taken.add(slot.getTime());
  return slot;
}
