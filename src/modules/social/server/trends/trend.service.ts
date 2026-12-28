import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Prisma, SocialTrendItem } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { localDayKey, toLocal } from '@/shared/lib/zoned-time';
import { logAudit } from '@/shared/server/audit.service';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { getUpcomingOccasions } from '../../config/festival-calendar';
import { POST_CONTENT_MAX_LENGTH } from '../../config/posts';
import {
  GOOGLE_FAILED_LINE,
  GOOGLE_SOURCE_NAME,
  GOOGLE_WAITING_LINE,
  TREND_HIDDEN_DAYS,
  TREND_IDEA_FORMAT_LABELS,
  TREND_LINK_MAX_LENGTH,
  TREND_MAX_DAYS,
  TREND_NOTE_MAX_LENGTH,
  TREND_TITLE_MAX_LENGTH,
  trendAge,
} from '../../config/trends';
import type { TrendIdeas, TrendItem, TrendSourceItem, TrendsResponse } from '../../types/trend';
import { aiSettingsService } from '../ai/ai-settings.service';
import { brandKitText } from '../ai/campaign-theme.service';
import { isSameTopic } from '../ai/campaign-theme.prompt';
import { askClaude } from '../ai/claude.client';
import { loadUsedTopics } from '../ai/weekly-plan.context';
import { competitorHandle } from '../analytics/competitor.service';
import { planService } from '../billing/plan.service';
import { notificationService } from '../notifications/notification.service';
import { postService } from '../posts/post.service';
import { isSensitive } from './sensitive';
import {
  cleanIdeas,
  readStoredIdeas,
  trendAliases,
  TrendIdeasFormat,
  trendIdeasInput,
  trendIdeasTask,
  type IdeaSourceItem,
  type StoredIdea,
} from './trend-ideas';
import { loadClient, type TrendClient } from './trend-client';
import { cleanLink, dedupeKey, saveTrends } from './trend.store';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Per kind of source, so that busy feeds never push out a competitor's post or one added by hand. */
const MAX_ITEMS = 150;
/** Searches are read every day and are soon over, so only the newest are of use. */
const MAX_SEARCHES = 100;
const OCCASION_DAYS = 45;
/** Posts that are planned this far ahead count as "already planned". */
const PLANNED_DAYS = 60;
/** Google searches are read every morning; without a good read for this long they are not shown. */
const GOOGLE_STALE_MS = 36 * 60 * 60 * 1000;
/** What the AI gets, per source, so that one busy source does not crowd out the others. */
const AI_ITEMS_PER_ORIGIN = 20;
const SAVE_ATTEMPTS = 3;
/** Own versions of a reel are added to the set of ten. */
const MAX_STORED_IDEAS = 20;

// ----------------------------------------------------------------------------- what is sent in

export const addTrendSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Give the trend a name')
    .max(TREND_TITLE_MAX_LENGTH, 'The name is too long'),
  link: z
    .string()
    .trim()
    .max(TREND_LINK_MAX_LENGTH, 'The link is too long')
    .refine((link) => cleanLink(link) !== null, 'Paste the full link, starting with https://'),
  /** 'YYYY-MM-DD' */
  date: z.iso.date('Pick a valid date'),
  kind: z.enum(['TOPIC', 'FORMAT', 'AUDIO']),
  region: z.enum(['INDIA', 'GLOBAL', 'UNKNOWN']),
  note: z.string().trim().max(TREND_NOTE_MAX_LENGTH, 'The note is too long').default(''),
});
export type AddTrendBody = z.infer<typeof addTrendSchema>;

export const markTrendSchema = z.object({ dismissed: z.boolean() });

export const trendDraftSchema = z.object({
  itemId: z.string().min(1),
  ideaId: z.string().min(1).nullish(),
  content: z
    .string()
    .trim()
    .min(1, 'Write the caption first')
    .max(POST_CONTENT_MAX_LENGTH, 'The caption is too long'),
  integrationIds: z.array(z.string().min(1)).min(1, 'Select at least one channel').max(50),
  date: z.iso.datetime({ offset: true }),
});
export type TrendDraftBody = z.infer<typeof trendDraftSchema>;

/** Items of this client, and those for the whole workspace. Never those of another client. */
function visibleWhere({
  organizationId,
  customerId,
}: TrendClient): Prisma.SocialTrendItemWhereInput {
  return {
    organizationId,
    OR: [{ customerId }, { customerId: null, origin: { in: ['GOOGLE', 'FEED'] } }],
  };
}

// ------------------------------------------------------------------------------------ sources

interface LoadedSources {
  sources: TrendSourceItem[];
  googleNote: string | null;
  /** Competitors, channels and feeds that still exist; items of any other are not shown. */
  liveRefs: Set<string>;
}

async function loadSources(
  { organizationId, customerId }: TrendClient,
  now: Date
): Promise<LoadedSources> {
  const [rows, competitors, channels] = await Promise.all([
    prisma.socialTrendSource.findMany({
      where: { organizationId, OR: [{ customerId }, { customerId: null }] },
      orderBy: { name: 'asc' },
    }),
    prisma.socialCompetitor.findMany({
      where: { organizationId, customerId },
      select: { id: true, externalId: true },
    }),
    prisma.socialIntegration.findMany({
      where: { organizationId, customerId, deletedAt: null },
      select: { id: true },
    }),
  ]);
  const toSource = (row: (typeof rows)[number]): TrendSourceItem => ({
    id: row.id,
    origin: row.origin,
    name: row.name,
    lastOkAt: row.lastOkAt?.toISOString() ?? null,
    failed: row.status === 'FAILED',
    note: row.note,
  });
  const waiting = (id: string, origin: TrendSourceItem['origin'], name: string) => ({
    id,
    origin,
    name,
    lastOkAt: null,
    failed: false,
    note: 'Read for the first time tomorrow morning',
  });

  const google = rows.find((row) => row.origin === 'GOOGLE');
  const isGoogleOk =
    google?.status === 'OK' &&
    google.lastOkAt !== null &&
    now.getTime() - google.lastOkAt.getTime() < GOOGLE_STALE_MS;
  const feeds = rows.filter((row) => row.origin === 'FEED');
  const own = rows.find((row) => row.origin === 'OWN_POST' && row.customerId === customerId);
  return {
    googleNote: isGoogleOk ? null : google ? GOOGLE_FAILED_LINE : GOOGLE_WAITING_LINE,
    liveRefs: new Set([...feeds, ...competitors, ...channels].map((row) => row.id)),
    sources: [
      google ? toSource(google) : waiting('google', 'GOOGLE', GOOGLE_SOURCE_NAME),
      ...competitors.map((competitor) => {
        const row = rows.find((item) => item.sourceKey === `COMPETITOR:${competitor.id}`);
        return row
          ? toSource(row)
          : waiting(competitor.id, 'COMPETITOR', `@${competitorHandle(competitor.externalId)}`);
      }),
      ...(own ? [toSource(own)] : []),
      ...feeds.map(toSource),
    ],
  };
}

// -------------------------------------------------------------------------------------- items

function toItem(
  row: SocialTrendItem & { marks: { fits: boolean | null; fitReason: string | null }[] },
  now: Date
): TrendItem {
  const age = trendAge(row.itemDate, now);
  const mark = row.marks.at(0);
  return {
    id: row.id,
    origin: row.origin,
    title: row.title,
    link: row.link,
    sourceName: row.sourceName,
    excerpt: row.excerpt,
    kind: row.kind,
    region: row.region,
    date: row.itemDate.toISOString(),
    dateKnown: row.dateKnown,
    ageDays: age.days,
    isFading: age.isFading,
    detail: row.detail,
    isSensitive: isSensitive(row.title, row.excerpt),
    fitReason: mark?.fits ? mark.fitReason : null,
  };
}

/** Newest first, with what may be over at the end. */
function byAge(a: TrendItem, b: TrendItem): number {
  return Number(a.isFading) - Number(b.isFading) || b.date.localeCompare(a.date);
}

/** Everything the client's page shows, without what was dismissed for this client. */
async function loadItems(
  client: TrendClient,
  { googleNote, liveRefs }: LoadedSources,
  now: Date,
  days: number
): Promise<{ items: TrendItem[]; searches: TrendItem[] }> {
  const base = {
    ...visibleWhere(client),
    itemDate: { gte: new Date(now.getTime() - days * DAY_MS) },
    marks: { none: { customerId: client.customerId, dismissedAt: { not: null } } },
  } satisfies Prisma.SocialTrendItemWhereInput;
  const include = {
    marks: { where: { customerId: client.customerId }, select: { fits: true, fitReason: true } },
  };
  const newest = (where: Prisma.SocialTrendItemWhereInput, take: number) =>
    prisma.socialTrendItem.findMany({
      where: { ...base, ...where },
      include,
      orderBy: { itemDate: 'desc' },
      take,
    });
  const refId = { in: [...liveRefs] };
  const [groups, googleRows] = await Promise.all([
    Promise.all([
      newest({ origin: 'MANUAL' }, MAX_ITEMS),
      newest({ origin: 'COMPETITOR', refId, multiple: { not: null } }, MAX_ITEMS),
      newest({ origin: 'OWN_POST', refId, multiple: { not: null } }, MAX_ITEMS),
      newest({ origin: 'FEED', refId }, MAX_ITEMS),
    ]),
    googleNote ? [] : newest({ origin: 'GOOGLE' }, MAX_SEARCHES),
  ]);
  const searches = googleRows.map((row) => toItem(row, now)).sort(byAge);
  return {
    searches,
    items: [
      ...groups.flat().map((row) => toItem(row, now)),
      ...searches.filter((item) => item.fitReason !== null && !item.isSensitive),
    ].sort(byAge),
  };
}

async function loadOwnItem(client: TrendClient, id: string): Promise<SocialTrendItem> {
  const item = await prisma.socialTrendItem.findFirst({ where: { ...visibleWhere(client), id } });
  if (!item) throw new HttpError(404, 'Trend not found');
  return item;
}

// -------------------------------------------------------------------------------------- ideas

/** What the client's posts of the last 30 days are about, and everything planned from now on. */
export async function loadPlannedTopics(
  { organizationId, customerId }: TrendClient,
  now: Date
): Promise<string[]> {
  const channels = await prisma.socialIntegration.findMany({
    where: { organizationId, customerId, deletedAt: null },
    select: { id: true },
  });
  return loadUsedTopics(
    organizationId,
    customerId,
    channels.map((channel) => channel.id),
    { start: now, end: new Date(now.getTime() + PLANNED_DAYS * DAY_MS) }
  );
}

async function loadIdeas(client: TrendClient, now: Date): Promise<TrendIdeas | null> {
  const { organizationId, customerId } = client;
  const set = await prisma.socialTrendIdeaSet.findFirst({ where: { organizationId, customerId } });
  if (!set) return null;
  const stored = readStoredIdeas(set.ideas);
  const [items, topics] = await Promise.all([
    prisma.socialTrendItem.findMany({
      where: { ...visibleWhere(client), id: { in: stored.map((idea) => idea.itemId) } },
    }),
    // Posts planned after the ideas were made count too.
    stored.some((idea) => !idea.isDrafted) ? loadPlannedTopics(client, now) : [],
  ]);
  const byId = new Map(items.map((item) => [item.id, item]));
  return {
    leftOut: set.leftOut,
    generatedAt: set.generatedAt.toISOString(),
    ideas: stored.flatMap(({ similarTo, ...idea }) => {
      const item = byId.get(idea.itemId);
      if (!item) return [];
      const planned = idea.isDrafted
        ? null
        : (similarTo ?? topics.find((topic) => isSameTopic(topic, idea.caption)) ?? null);
      return [
        {
          ...idea,
          similarTo: planned,
          itemTitle: item.title,
          itemLink: item.link,
          itemSource: item.sourceName,
          itemKind: item.kind,
        },
      ];
    }),
  };
}

/** Newest first per source, and nothing that reads like bad news. */
function itemsForAi(items: readonly TrendItem[]): IdeaSourceItem[] {
  const counts = new Map<string, number>();
  return items.filter((item) => {
    const count = counts.get(item.origin) ?? 0;
    if (item.isSensitive || count >= AI_ITEMS_PER_ORIGIN) return false;
    counts.set(item.origin, count + 1);
    return true;
  });
}

/** Puts an idea before the ones that are there. It was paid for, so the others stay. */
export async function addIdea(
  { organizationId, customerId }: TrendClient,
  idea: StoredIdea
): Promise<void> {
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const set = await prisma.socialTrendIdeaSet.findFirst({
      where: { organizationId, customerId },
    });
    const ideas = [idea, ...readStoredIdeas(set?.ideas)].slice(0, MAX_STORED_IDEAS);
    const data = { ideas: toJson(ideas), generatedAt: new Date(), version: randomUUID() };
    if (set) {
      const { count } = await prisma.socialTrendIdeaSet.updateMany({
        where: { id: set.id, version: set.version },
        data,
      });
      if (count > 0) return;
      continue;
    }
    const { count } = await prisma.socialTrendIdeaSet.createMany({
      data: [{ ...data, organizationId, customerId }],
      skipDuplicates: true,
    });
    if (count > 0) return;
  }
  throw new HttpError(409, 'Somebody else changed the ideas at this moment. Try again.');
}

async function saveFits(
  { customerId }: TrendClient,
  searchIds: readonly string[],
  fits: ReadonlyMap<string, string>
): Promise<void> {
  await prisma.socialTrendMark.updateMany({
    where: { customerId, itemId: { in: [...searchIds] } },
    data: { fits: false, fitReason: null },
  });
  for (const [itemId, fitReason] of fits) {
    await prisma.socialTrendMark.upsert({
      where: { itemId_customerId: { itemId, customerId } },
      update: { fits: true, fitReason },
      create: { itemId, customerId, fits: true, fitReason },
    });
  }
}

/**
 * Marks an idea as used, or not used after all. False when it was so already, so that two people
 * who press at the same moment never make two drafts of one idea.
 */
async function setDrafted(
  { organizationId, customerId }: TrendClient,
  ideaId: string,
  isDrafted: boolean
): Promise<boolean> {
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const set = await prisma.socialTrendIdeaSet.findFirst({
      where: { organizationId, customerId },
    });
    const ideas = readStoredIdeas(set?.ideas);
    const idea = ideas.find((item) => item.id === ideaId);
    if (!set || !idea || idea.isDrafted === isDrafted) return false;
    const { count } = await prisma.socialTrendIdeaSet.updateMany({
      where: { id: set.id, version: set.version },
      data: {
        ideas: toJson(ideas.map((item) => (item.id === ideaId ? { ...item, isDrafted } : item))),
        version: randomUUID(),
      },
    });
    if (count > 0) return true;
    // Another idea of the set was used at this moment: look again.
  }
  return false;
}

function toJson(ideas: readonly StoredIdea[]): Prisma.InputJsonValue {
  return ideas as unknown as Prisma.InputJsonValue;
}

/** For whoever makes the media. Another account's post is an example of a format, nothing more. */
function formatBrief({ sourceName, detail, link }: SocialTrendItem): string {
  return [
    `Our own version of a post of ${sourceName}, for its format only: ${link}`,
    ...(detail ? [`Why this one: ${detail}`] : []),
    'Film it new. Do not use their words, pictures, video or sound edit.',
  ].join('\n');
}

// ------------------------------------------------------------------------------------- service

/** For the agency only: nothing of this may be shown in the client portal. */
export const trendService = {
  async list(scope: ClientScope, { older = false } = {}): Promise<TrendsResponse> {
    const client = await loadClient(scope);
    const { organizationId, customerId } = client;
    const now = new Date();
    const loaded = await loadSources(client, now);
    const [{ items, searches }, ideas, aiReady] = await Promise.all([
      loadItems(client, loaded, now, older ? TREND_MAX_DAYS : TREND_HIDDEN_DAYS),
      loadIdeas(client, now),
      aiSettingsService
        .isTextConfigured({ organizationId, customerIds: [customerId] })
        .catch(() => false),
    ]);
    const today = localDayKey(toLocal(now, client.timeZone));
    return {
      clientName: client.name,
      aiReady,
      items,
      searches,
      googleNote: loaded.googleNote,
      occasions: getUpcomingOccasions(new Date(`${today}T00:00:00Z`), OCCASION_DAYS).map(
        ({ id, name, date, daysUntil }) => ({ id, name, date, daysUntil })
      ),
      sources: loaded.sources,
      ideas,
    };
  },

  /** "Add a trend": for this client only. A trend that was dismissed comes back. */
  async add(scope: ClientScope, body: AddTrendBody, userId: string): Promise<void> {
    const client = await loadClient(scope);
    const { organizationId, customerId, timeZone } = client;
    const now = new Date();
    if (body.date > localDayKey(toLocal(now, timeZone))) {
      throw new HttpError(400, 'The date is in the future');
    }
    const date = new Date(`${body.date}T00:00:00Z`);
    if (trendAge(date, now).isHidden) {
      throw new HttpError(
        400,
        `This is more than ${TREND_HIDDEN_DAYS} days ago, so it would not be shown. Use the day you last saw it.`
      );
    }
    const owner = { organizationId, customerId };
    const key = dedupeKey(owner, 'MANUAL', null, cleanLink(body.link) ?? body.link);
    const existing = await prisma.socialTrendItem.findUnique({
      where: { dedupeKey: key },
      select: {
        id: true,
        itemDate: true,
        marks: { where: { customerId }, select: { dismissedAt: true } },
      },
    });
    // One that is too old to be shown may be rising again, so it can be added with a new date.
    if (
      existing &&
      !existing.marks.some((mark) => mark.dismissedAt) &&
      !trendAge(existing.itemDate, now).isHidden
    ) {
      throw new HttpError(409, 'This link is already on the list of this client');
    }
    await saveTrends(
      owner,
      'MANUAL',
      null,
      [
        {
          title: body.title,
          link: body.link,
          sourceName: new URL(body.link).hostname.replace(/^www\./, ''),
          excerpt: body.note || null,
          kind: body.kind,
          region: body.region,
          date,
          createdById: userId,
        },
      ],
      now
    );
    if (existing) {
      await prisma.socialTrendMark.updateMany({
        where: { itemId: existing.id, customerId },
        data: { dismissedAt: null },
      });
    }
  },

  /** "Not for this client", and its undo. Other clients keep the item. */
  async setDismissed(scope: ClientScope, id: string, dismissed: boolean): Promise<void> {
    const client = await loadClient(scope);
    const { customerId } = client;
    const item = await loadOwnItem(client, id);
    const dismissedAt = dismissed ? new Date() : null;
    await prisma.socialTrendMark.upsert({
      where: { itemId_customerId: { itemId: item.id, customerId } },
      update: { dismissedAt },
      create: { itemId: item.id, customerId, dismissedAt },
    });
  },

  /** "Ideas for this client": one AI call, only when a person asks for it. */
  async suggest(scope: ClientScope): Promise<void> {
    const client = await loadClient(scope);
    const { organizationId, customerId } = client;
    await planService.assertFeature(organizationId, 'ai');
    if (
      !(await aiSettingsService.isTextConfigured({ organizationId, customerIds: [customerId] }))
    ) {
      throw new HttpError(
        400,
        'AI is not set up. Add an AI provider key for this client on the AI assistant page.'
      );
    }
    const now = new Date();
    const loaded = await loadSources(client, now);
    const { items, searches } = await loadItems(client, loaded, now, TREND_HIDDEN_DAYS);
    const given = itemsForAi([...items.filter((item) => item.origin !== 'GOOGLE'), ...searches]);
    if (given.length === 0) {
      throw new HttpError(400, 'There is no trend to work with yet. Add one by hand first.');
    }
    const [plannedTopics, brandKit, competitors] = await Promise.all([
      loadPlannedTopics(client, now),
      brandKitText(scope),
      prisma.socialCompetitor.findMany({
        where: { organizationId, customerId },
        select: { name: true, externalId: true },
      }),
    ]);
    const aliases = trendAliases(given);
    const answer = await askClaude({
      scope,
      feature: 'trend-ideas',
      schema: TrendIdeasFormat,
      task: trendIdeasTask(),
      input: trendIdeasInput({ clientName: client.name, aliases, plannedTopics }),
      effort: 'medium',
    });
    const { ideas, leftOut, fits } = cleanIdeas(answer, {
      aliases,
      plannedTopics,
      known: brandKit,
      otherNames: competitors.flatMap(({ name, externalId }) => [
        name,
        competitorHandle(externalId),
      ]),
    });
    await saveFits(
      client,
      given.filter((item) => item.origin === 'GOOGLE').map((item) => item.id),
      fits
    );
    if (ideas.length === 0) {
      // The ideas from before stay; they were paid for too.
      throw new HttpError(
        422,
        'The AI found no idea that suits this client and keeps to the rules. Add a trend by hand, or try again tomorrow.'
      );
    }
    const data = {
      ideas: toJson(ideas.map((idea) => ({ ...idea, id: randomUUID() }))),
      leftOut,
      generatedAt: now,
      version: randomUUID(),
    };
    await prisma.socialTrendIdeaSet.upsert({
      where: { customerId },
      update: data,
      create: { ...data, organizationId, customerId },
    });
  },

  /**
   * "Make draft": a draft in the agency's own review, never scheduled and never sent. A person
   * takes it from there like any other draft.
   */
  async makeDraft(
    scope: ClientScope,
    body: TrendDraftBody,
    userId: string
  ): Promise<{ group: string }> {
    const client = await loadClient(scope);
    const { organizationId, customerId } = client;
    const item = await loadOwnItem(client, body.itemId);
    const { ideaId } = body;
    const brief: string[] = [];
    if (ideaId) {
      const set = await prisma.socialTrendIdeaSet.findFirst({
        where: { organizationId, customerId },
      });
      const idea = readStoredIdeas(set?.ideas).find((entry) => entry.id === ideaId);
      if (!idea || idea.itemId !== item.id) {
        throw new HttpError(404, 'This idea is not there any more. Load the page again.');
      }
      if (!(await setDrafted(client, ideaId, true))) {
        throw new HttpError(409, 'A draft of this idea was made already. Look in the calendar.');
      }
      brief.push(`${TREND_IDEA_FORMAT_LABELS[idea.format]}. Opens with: ${idea.hook}`);
    }
    if (item.origin === 'COMPETITOR') brief.push(formatBrief(item));

    let group: string;
    try {
      ({ group } = await postService.create(
        scope,
        {
          type: 'draft',
          date: body.date,
          tagIds: [],
          posts: [...new Set(body.integrationIds)].map((integrationId) => ({
            integrationId,
            values: [{ content: body.content, mediaIds: [], delay: 0 }],
          })),
        },
        ideaId ? 'AI' : 'WEB'
      ));
    } catch (error) {
      if (ideaId) await setDrafted(client, ideaId, false);
      throw error;
    }
    await prisma.socialPost.updateMany({
      where: { organizationId, customerId, group, deletedAt: null },
      // `description` is never published; it tells whoever makes the media what to make.
      data: { approvalStep: 'INTERNAL', ...(brief.length > 0 ? { description: brief.join('\n') } : {}) },
    });
    await logAudit({
      action: 'trend.make_draft',
      targetType: 'post_group',
      targetId: group,
      metadata: { customerId, trend: item.title, link: item.link, ai: Boolean(ideaId) },
    });
    void notificationService
      .approvalNeeded(organizationId, customerId, group, 'INTERNAL', userId)
      .catch((error) => console.error('[trends] approval_needed notify failed', error));
    return { group };
  },
};
