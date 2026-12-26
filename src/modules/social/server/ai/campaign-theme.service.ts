import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Prisma, SocialCampaignTheme } from '@/generated/prisma/client';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { addLocalDays, fromLocal, localDayKey, toLocal } from '@/shared/lib/zoned-time';
import { logAudit } from '@/shared/server/audit.service';
import { singleAssignedCustomerId, type ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { BRAND_KIT_FIELDS } from '../../config/brand-kit';
import {
  CAMPAIGN_ANGLE_MAX_LENGTH,
  CAMPAIGN_CTA_MAX_LENGTH,
  CAMPAIGN_FOCUS_MAX_LENGTH,
  CAMPAIGN_GOALS,
  CAMPAIGN_HOOK_MAX_LENGTH,
  CAMPAIGN_MESSAGE_MAX_LENGTH,
  CAMPAIGN_MONTHS,
  CAMPAIGN_TITLE_MAX_LENGTH,
} from '../../config/campaign-themes';
import { TAG_DEFAULT_COLOR } from '../../config/settings';
import type {
  CampaignAngle,
  CampaignDrafting,
  CampaignMonth,
  CampaignThemeItem,
  CampaignThemeOption,
  CampaignThemesResponse,
  CampaignWeekOutlook,
} from '../../types/campaign-theme';
import { planService } from '../billing/plan.service';
import { tagRepository } from '../tags/tag.repository';
import { aiSettingsService } from './ai-settings.service';
import { brandKitService } from './brand-kit.service';
import {
  CampaignOptionsFormat,
  cleanOptions,
  longDay,
  suggestInput,
  suggestTask,
  type CampaignOptions,
  type PlanTheme,
} from './campaign-theme.prompt';
import {
  inRange,
  monthOfWeek,
  monthRange,
  nextMonths,
  parseDay,
  remainingWeeks,
  weekTarget,
  type CampaignWeek,
} from './campaign-theme.weeks';
import { askClaude } from './claude.client';
import { loadUsedTopics, weekOccasionsFact } from './weekly-plan.context';
import { enqueueCampaignWeek } from './weekly-plan.queue';
import type { PlanWeek } from './weekly-plan.schedule';
import { plainRule } from './writing-rules.prompt';

/** A run that made no progress for this long has lost its job, so it may be started again. */
const STALE_RUN_MS = 30 * 60 * 1000;
const LOST_RUN_NOTE = 'The drafting stopped halfway. Press "Draft the month" to go on.';
const NOTE_LENGTH = 300;

// ----------------------------------------------------------------------------- what is sent in

const oneLine = (label: string, max: number) =>
  z
    .string()
    .transform(plainRule)
    .pipe(z.string().max(max, `${label} can have at most ${max} characters`));
const required = (label: string, max: number) =>
  z
    .string()
    .transform(plainRule)
    .pipe(
      z.string().min(1, `${label} is empty`).max(max, `${label} can have at most ${max} characters`)
    );

const day = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return localDayKey(addLocalDays(parseDay(value), 0)) === value;
}, 'Pick a valid date');

export const suggestThemesSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Pick a month'),
  goal: z.enum(CAMPAIGN_GOALS.map((goal) => goal.value)),
  focus: required('What to promote', CAMPAIGN_FOCUS_MAX_LENGTH),
  launchDate: day.nullish(),
});
export type SuggestThemesBody = z.infer<typeof suggestThemesSchema>;

const saveSchema = z.object({
  action: z.literal('save'),
  title: required('The title', CAMPAIGN_TITLE_MAX_LENGTH),
  message: required('The message', CAMPAIGN_MESSAGE_MAX_LENGTH),
  hook: oneLine('The hook', CAMPAIGN_HOOK_MAX_LENGTH),
  cta: oneLine('The call to action', CAMPAIGN_CTA_MAX_LENGTH),
  angles: z
    .array(z.object({ monday: day, angle: oneLine('A week angle', CAMPAIGN_ANGLE_MAX_LENGTH) }))
    .max(6, 'Too many weeks'),
});
export type SaveThemeBody = z.infer<typeof saveSchema>;

export const campaignThemeChangeSchema = z.discriminatedUnion('action', [
  saveSchema,
  z.object({ action: z.literal('draft') }),
  z.object({ action: z.literal('end') }),
]);
export type CampaignThemeChange = z.infer<typeof campaignThemeChangeSchema>;

// -------------------------------------------------------------------------- reading stored data

function readAngles(value: Prisma.JsonValue): CampaignAngle[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const { monday, angle } = (item ?? {}) as { monday?: unknown; angle?: unknown };
    return typeof monday === 'string' && typeof angle === 'string' ? [{ monday, angle }] : [];
  });
}

export function readMondays(value: Prisma.JsonValue): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

function isLost(theme: Pick<SocialCampaignTheme, 'draftStatus' | 'updatedAt'>): boolean {
  return theme.draftStatus === 'RUNNING' && theme.updatedAt.getTime() < Date.now() - STALE_RUN_MS;
}

function toDrafting(theme: SocialCampaignTheme): CampaignDrafting {
  const lost = isLost(theme);
  return {
    status: lost ? 'STOPPED' : theme.draftStatus,
    weeks: readMondays(theme.draftWeeks).length,
    weeksDone: theme.draftWeeksDone,
    note: lost ? LOST_RUN_NOTE : theme.draftNote,
  };
}

function toItem(theme: SocialCampaignTheme, draftsToCheck: number): CampaignThemeItem {
  return {
    id: theme.id,
    month: theme.month,
    goal: theme.goal,
    focus: theme.focus,
    launchDate: theme.launchDate,
    status: theme.status === 'ACTIVE' ? 'ACTIVE' : 'DRAFT',
    options: (Array.isArray(theme.options)
      ? theme.options
      : []) as unknown as CampaignThemeOption[],
    chosen:
      theme.status === 'ACTIVE' && theme.title !== null
        ? {
            title: theme.title,
            message: theme.message ?? '',
            hook: theme.hook ?? '',
            cta: theme.cta ?? '',
            angles: readAngles(theme.angles),
          }
        : null,
    tagId: theme.tagId,
    drafting: toDrafting(theme),
    draftsToCheck,
  };
}

export function toPlanTheme(theme: SocialCampaignTheme, monday: string): PlanTheme {
  return {
    id: theme.id,
    month: theme.month,
    goal: theme.goal,
    focus: theme.focus,
    launchDate: theme.launchDate,
    title: theme.title ?? '',
    message: theme.message ?? '',
    hook: theme.hook ?? '',
    cta: theme.cta ?? '',
    angle: readAngles(theme.angles).find((item) => item.monday === monday)?.angle ?? '',
    tagId: theme.tagId,
  };
}

// --------------------------------------------------------------------------------- the client

interface CampaignClient {
  organizationId: string;
  customerId: string;
  name: string;
  aiImages: boolean;
  timeZone: string;
}

/** Themes are always those of one client, whoever asks. */
async function loadClient(scope: ClientScope): Promise<CampaignClient> {
  const { organizationId } = scope;
  const customerId = singleAssignedCustomerId(scope);
  if (!customerId) throw new HttpError(400, 'Select one client first');
  const [customer, organization] = await Promise.all([
    prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null },
      select: { name: true, autoPlanImages: true },
    }),
    prisma.organization.findUnique({ where: { id: organizationId }, select: { timeZone: true } }),
  ]);
  if (!customer) throw new HttpError(404, 'Client not found');
  return {
    organizationId,
    customerId,
    name: customer.name,
    aiImages: customer.autoPlanImages,
    timeZone: resolveTimeZone(organization?.timeZone),
  };
}

async function loadTheme(
  { organizationId, customerId }: CampaignClient,
  id: string,
  statuses: readonly ('DRAFT' | 'ACTIVE')[]
): Promise<SocialCampaignTheme> {
  const theme = await prisma.socialCampaignTheme.findFirst({
    where: { id, organizationId, customerId },
  });
  if (!theme) throw new HttpError(404, 'Campaign theme not found');
  if (!statuses.some((status) => status === theme.status)) {
    throw new HttpError(
      409,
      'This theme was changed in the meantime. Close the window and look again.'
    );
  }
  return theme;
}

async function loadChannelIds({ organizationId, customerId }: CampaignClient): Promise<string[]> {
  const rows = await prisma.socialIntegration.findMany({
    where: { organizationId, customerId, deletedAt: null, disabled: false },
    select: { id: true },
  });
  if (rows.length === 0) throw new HttpError(400, 'Connect a channel of this client first');
  return rows.map((row) => row.id);
}

async function assertAiReady({ organizationId, customerId }: CampaignClient): Promise<void> {
  await planService.assertFeature(organizationId, 'ai');
  if (!(await aiSettingsService.isTextConfigured({ organizationId, customerIds: [customerId] }))) {
    throw new HttpError(
      400,
      'AI is not set up. Add an AI provider key for this client on the AI assistant page.'
    );
  }
}

// -------------------------------------------------------------------------- weeks and their gaps

interface PlacedPost {
  publishDate: Date;
  tagIds: string[];
}

/** Every post of the client in these months, whoever made it, by its place on the calendar. */
async function loadPlacedPosts(
  { organizationId, customerId, timeZone }: CampaignClient,
  months: readonly string[]
): Promise<PlacedPost[]> {
  const rows = await prisma.socialPost.findMany({
    where: {
      organizationId,
      customerId,
      deletedAt: null,
      parentPostId: null,
      publishDate: {
        gte: monthRange(months[0], timeZone).start,
        lt: monthRange(months[months.length - 1], timeZone).end,
      },
    },
    select: { publishDate: true, tags: { select: { tagId: true } } },
  });
  return rows.map((row) => ({
    publishDate: row.publishDate,
    tagIds: row.tags.map((tag) => tag.tagId),
  }));
}

/** What a run would add to this week; nothing when the theme has drafts in it already. */
function weekOutlook(
  { monday, days }: CampaignWeek,
  posts: readonly PlacedPost[],
  tagId: string | null,
  timeZone: string
): CampaignWeekOutlook {
  const first = parseDay(monday);
  const keys = Array.from({ length: 7 }, (_, offset) => localDayKey(addLocalDays(first, offset)));
  const inMonth = posts.flatMap((post) => {
    const offset = keys.indexOf(localDayKey(toLocal(post.publishDate, timeZone)));
    return offset >= 0 ? [{ offset, tagIds: post.tagIds }] : [];
  });
  const isDrafted = tagId !== null && inMonth.some((post) => post.tagIds.includes(tagId));
  const taken = new Set(
    inMonth.filter((post) => inRange(days, post.offset)).map((post) => post.offset)
  );
  return {
    monday,
    from: keys[days.from],
    to: keys[days.to],
    ...(isDrafted ? { min: 0, max: 0 } : weekTarget(days, taken.size)),
  };
}

async function countDraftsToCheck(
  { organizationId, customerId, timeZone }: CampaignClient,
  { month, tagId }: Pick<SocialCampaignTheme, 'month' | 'tagId'>
): Promise<number> {
  if (!tagId) return 0;
  const { start, end } = monthRange(month, timeZone);
  return prisma.socialPost.count({
    where: {
      organizationId,
      customerId,
      deletedAt: null,
      parentPostId: null,
      state: 'DRAFT',
      approvalStep: 'INTERNAL',
      publishDate: { gte: start, lt: end },
      tags: { some: { tagId } },
    },
  });
}

function isTakenKey(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'P2002';
}

// ---------------------------------------------------------------------------------- for the plan

/** A theme in use, with what the weekly plan has to know about its own run. */
export interface ActiveTheme {
  theme: PlanTheme;
  /** "Draft the month" is on its way to this week. */
  isDrafting: boolean;
}

/** The ACTIVE theme of the month this week belongs to, with the angle of the week. */
export async function loadActiveTheme(
  organizationId: string,
  customerId: string,
  week: PlanWeek
): Promise<ActiveTheme | null> {
  const row = await prisma.socialCampaignTheme.findFirst({
    where: { organizationId, customerId, month: monthOfWeek(week), status: 'ACTIVE' },
  });
  if (!row) return null;
  const monday = localDayKey(week.monday);
  return {
    theme: toPlanTheme(row, monday),
    isDrafting:
      row.draftStatus === 'RUNNING' &&
      !isLost(row) &&
      readMondays(row.draftWeeks).indexOf(monday) >= row.draftWeeksDone,
  };
}

/**
 * The tag with the theme's title, for its drafts. A tag that was deleted comes back, so that the
 * drafts made before are still known as those of this theme.
 */
export async function ensureThemeTag(
  organizationId: string,
  customerId: string,
  theme: Pick<PlanTheme, 'id' | 'title' | 'tagId'>
): Promise<string> {
  if (theme.tagId) {
    const { count } = await prisma.socialTag.updateMany({
      where: { id: theme.tagId, organizationId, customerId },
      data: { deletedAt: null },
    });
    if (count > 0) return theme.tagId;
  }
  const tag =
    (await tagRepository.findByName(organizationId, customerId, theme.title)) ??
    (await tagRepository.create(organizationId, customerId, {
      name: theme.title,
      color: TAG_DEFAULT_COLOR,
    }));
  await prisma.socialCampaignTheme.updateMany({
    where: { id: theme.id, organizationId, customerId },
    data: { tagId: tag.id },
  });
  return tag.id;
}

export async function brandKitText(scope: ClientScope): Promise<string> {
  const kit = await brandKitService.get(scope);
  return BRAND_KIT_FIELDS.flatMap(({ key }) => kit[key]?.trim() || []).join('\n');
}

/** Ends a run with a reason for the screen. A run that was replaced or ended stays as it is. */
export async function stopRun(themeId: string, runId: string, reason: string): Promise<void> {
  await prisma.socialCampaignTheme.updateMany({
    where: { id: themeId, draftRunId: runId, draftStatus: 'RUNNING' },
    data: { draftStatus: 'STOPPED', draftNote: reason.slice(0, NOTE_LENGTH) },
  });
}

// ------------------------------------------------------------------------------------- service

/** For the agency only: nothing of this may be shown in the client portal. */
export const campaignThemeService = {
  async list(scope: ClientScope): Promise<CampaignThemesResponse> {
    const client = await loadClient(scope);
    const { organizationId, customerId, timeZone } = client;
    const now = new Date();
    const months = nextMonths(now, timeZone, CAMPAIGN_MONTHS);
    const [rows, posts, aiReady] = await Promise.all([
      prisma.socialCampaignTheme.findMany({
        where: {
          organizationId,
          customerId,
          month: { in: months },
          status: { in: ['DRAFT', 'ACTIVE'] },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      loadPlacedPosts(client, months),
      aiSettingsService
        .isTextConfigured({ organizationId, customerIds: [customerId] })
        .catch(() => false),
    ]);

    return {
      today: localDayKey(toLocal(now, timeZone)),
      aiReady,
      aiImages: client.aiImages,
      months: await Promise.all(
        months.map(async (month): Promise<CampaignMonth> => {
          const ofMonth = rows.filter((row) => row.month === month);
          const theme = ofMonth.find((row) => row.status === 'ACTIVE') ?? ofMonth[0] ?? null;
          const tagId = theme?.status === 'ACTIVE' ? theme.tagId : null;
          return {
            month,
            weeks: remainingWeeks(month, now, timeZone).map((week) =>
              weekOutlook(week, posts, tagId, timeZone)
            ),
            theme: theme && toItem(theme, await countDraftsToCheck(client, theme)),
          };
        })
      ),
    };
  },

  /** Asks the AI for themes and keeps them, so the team can choose later too. */
  async suggest(scope: ClientScope, body: SuggestThemesBody, userId: string): Promise<void> {
    const client = await loadClient(scope);
    const { organizationId, customerId, timeZone } = client;
    const { month, goal, focus } = body;
    const now = new Date();
    if (!nextMonths(now, timeZone, CAMPAIGN_MONTHS).includes(month)) {
      throw new HttpError(400, 'Pick this month or one of the next two');
    }
    const weeks = remainingWeeks(month, now, timeZone);
    if (weeks.length === 0) {
      throw new HttpError(400, 'This month has no days left to plan. Pick the next month.');
    }
    const launchDate = goal === 'LAUNCH' ? (body.launchDate ?? null) : null;
    if (launchDate && launchDate < localDayKey(toLocal(now, timeZone))) {
      throw new HttpError(400, 'The launch date is in the past');
    }
    const own = { organizationId, customerId, month };
    const assertNoActive = async () => {
      if (await prisma.socialCampaignTheme.count({ where: { ...own, status: 'ACTIVE' } })) {
        throw new HttpError(
          409,
          'This month already has a theme. End it before you choose another.'
        );
      }
    };
    await assertNoActive();
    await assertAiReady(client);
    const channelIds = await loadChannelIds(client);

    const single: ClientScope = { organizationId, customerIds: [customerId] };
    const weekInputs = weeks.map(({ week, days }) => ({
      from: localDayKey(addLocalDays(week.monday, days.from)),
      to: localDayKey(addLocalDays(week.monday, days.to)),
      occasions: weekOccasionsFact(week),
    }));
    const [recentTopics, brandKit] = await Promise.all([
      loadUsedTopics(organizationId, customerId, channelIds, {
        start: fromLocal(toLocal(now, timeZone), 0, timeZone),
        end: monthRange(month, timeZone).end,
      }),
      brandKitText(single),
    ]);

    let answer: CampaignOptions;
    try {
      answer = await askClaude({
        scope: single,
        feature: 'campaign-theme',
        schema: CampaignOptionsFormat,
        task: suggestTask({ goal, weeks: weekInputs }),
        input: suggestInput({
          clientName: client.name,
          goal,
          focus,
          launchDate,
          weeks: weekInputs,
          recentTopics,
        }),
        effort: 'medium',
      });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      console.error('[campaign-theme] the AI answer could not be read', error);
      throw new HttpError(502, 'The AI did not return usable themes. Try again.');
    }
    const known = [
      focus,
      brandKit,
      launchDate ? longDay(launchDate) : '',
      ...weekInputs.map((week) => week.occasions),
    ].join('\n');
    const options = cleanOptions(
      answer,
      weeks.map((week) => week.monday),
      known
    );
    if (options.length === 0) {
      throw new HttpError(
        502,
        'The AI did not return usable themes. Try again, or add more facts to what you promote.'
      );
    }

    // The AI takes a while; someone may have saved a theme in the meantime.
    await assertNoActive();
    const data = {
      goal,
      focus,
      launchDate,
      options: options as unknown as Prisma.InputJsonValue,
      createdById: userId,
    };
    const existing = await prisma.socialCampaignTheme.findFirst({
      where: { ...own, status: 'DRAFT' },
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    const { count } = existing
      ? await prisma.socialCampaignTheme.updateMany({
          where: { ...own, id: existing.id, status: 'DRAFT' },
          data,
        })
      : { count: 0 };
    const id = existing && count > 0 ? existing.id : randomUUID();
    if (count === 0) await prisma.socialCampaignTheme.create({ data: { ...own, ...data, id } });
    await logAudit({
      action: 'campaign_theme.suggest',
      targetType: 'social_campaign_theme',
      targetId: id,
      metadata: { customerId, month, goal, focus, titles: options.map((option) => option.title) },
    });
  },

  /** Puts a theme in use, or changes the one in use. */
  async save(scope: ClientScope, id: string, body: SaveThemeBody): Promise<void> {
    const client = await loadClient(scope);
    const { organizationId, customerId, timeZone } = client;
    const theme = await loadTheme(client, id, ['DRAFT', 'ACTIVE']);
    const { title, message, hook, cta } = body;
    if (monthRange(theme.month, timeZone).end <= new Date()) {
      throw new HttpError(400, 'This month is over. Suggest themes for another month.');
    }
    // The first week of a run makes the tag, so the title is fixed from the start of the run.
    if ((theme.tagId || theme.draftStatus === 'RUNNING') && title !== theme.title) {
      throw new HttpError(
        409,
        'The title is the tag on the drafts of this theme, so it can no longer change.'
      );
    }
    if (!theme.tagId) {
      const tag = await tagRepository.findByName(organizationId, customerId, title);
      const isThemeTag =
        tag !== null &&
        (await prisma.socialCampaignTheme.count({
          where: { organizationId, customerId, tagId: tag.id },
        })) > 0;
      if (tag && !isThemeTag) {
        throw new HttpError(409, `"${title}" is already a tag of this client. Change the title.`);
      }
    }

    // Weeks that are over are not on the screen any more, so their angles are kept.
    const angles = new Map(readAngles(theme.angles).map((item) => [item.monday, item]));
    const mondays = new Set(
      remainingWeeks(theme.month, new Date(), timeZone).map((week) => week.monday)
    );
    for (const item of body.angles) if (mondays.has(item.monday)) angles.set(item.monday, item);
    try {
      const { count } = await prisma.socialCampaignTheme.updateMany({
        where: {
          id,
          organizationId,
          customerId,
          status: theme.status,
          tagId: theme.tagId,
          // Not when somebody starts the drafts at this moment.
          draftRunId: theme.draftRunId,
        },
        data: {
          title,
          message,
          hook,
          cta,
          angles: [...angles.values()].map(({ monday, angle }) => ({ monday, angle })),
          status: 'ACTIVE',
          activeKey: `${customerId}:${theme.month}`,
        },
      });
      if (count === 0)
        throw new HttpError(409, 'This theme was changed in the meantime. Try again.');
    } catch (error) {
      if (isTakenKey(error)) {
        throw new HttpError(409, 'This month already has a theme. End it before you use another.');
      }
      throw error;
    }
    await logAudit({
      action: 'campaign_theme.save',
      targetType: 'social_campaign_theme',
      targetId: id,
      metadata: { customerId, month: theme.month, before: theme.status, title, message },
    });
  },

  /**
   * "Draft the month": queues the first week that needs drafts; every week queues the next one
   * (campaign-theme.drafts.ts). Pressing it again while it runs changes nothing.
   */
  async startDrafts(scope: ClientScope, id: string): Promise<void> {
    const client = await loadClient(scope);
    const { organizationId, customerId, timeZone } = client;
    const theme = await loadTheme(client, id, ['ACTIVE']);
    if (theme.draftStatus === 'RUNNING' && !isLost(theme)) return;
    await assertAiReady(client);
    await loadChannelIds(client);

    const posts = await loadPlacedPosts(client, [theme.month]);
    const weeks = remainingWeeks(theme.month, new Date(), timeZone)
      .map((week) => weekOutlook(week, posts, theme.tagId, timeZone))
      .filter((week) => week.max > 0)
      .map((week) => week.monday);
    if (weeks.length === 0) {
      throw new HttpError(409, 'Every week that is left in this month already has posts.');
    }

    const runId = randomUUID();
    const { count } = await prisma.socialCampaignTheme.updateMany({
      // Of two people who press it at the same time, only one starts a run.
      where: {
        id,
        organizationId,
        customerId,
        status: 'ACTIVE',
        draftRunId: theme.draftRunId,
        draftStatus: theme.draftStatus,
      },
      data: {
        draftStatus: 'RUNNING',
        draftRunId: runId,
        draftWeeks: weeks,
        draftWeeksDone: 0,
        draftNote: null,
      },
    });
    if (count === 0) return;
    try {
      await enqueueCampaignWeek({ organizationId, customerId, themeId: id, runId, index: 0 });
    } catch (error) {
      console.error('[campaign-theme] could not queue the first week', error);
      await stopRun(id, runId, 'The drafting could not start. Try again.');
      throw new HttpError(503, 'The drafting could not start. Try again in a minute.');
    }
    await logAudit({
      action: 'campaign_theme.draft_month',
      targetType: 'social_campaign_theme',
      targetId: id,
      metadata: { customerId, month: theme.month, title: theme.title, weeks },
    });
  },

  /** Stops using the theme. Its drafts and their tag stay. */
  async end(scope: ClientScope, id: string): Promise<void> {
    const client = await loadClient(scope);
    const { organizationId, customerId } = client;
    const theme = await loadTheme(client, id, ['ACTIVE']);
    await prisma.socialCampaignTheme.updateMany({
      where: { id, organizationId, customerId, status: 'ACTIVE' },
      data: { status: 'ENDED', activeKey: null },
    });
    if (theme.draftRunId) await stopRun(id, theme.draftRunId, 'The theme was ended.');
    await logAudit({
      action: 'campaign_theme.end',
      targetType: 'social_campaign_theme',
      targetId: id,
      metadata: { customerId, month: theme.month, title: theme.title },
    });
  },
};
