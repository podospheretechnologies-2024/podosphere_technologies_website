import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { CompetitorSnapshot, SocialCompetitor } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';
import {
  TREND_HIDDEN_DAYS,
  TREND_MAX_ACCOUNTS,
  TREND_MAX_DAYS,
  trendAge,
} from '../../config/trends';
import type { TrendIdea } from '../../types/trend';
import type { OwnVersion, TrendReel, TrendReelsResponse } from '../../types/trend-reels';
import { aiSettingsService } from '../ai/ai-settings.service';
import { brandKitText } from '../ai/campaign-theme.service';
import { askClaude } from '../ai/claude.client';
import { shorten } from '../ai/weekly-plan.learning';
import {
  isReel,
  parseCompetitorMedia,
  type CompetitorMediaItem,
} from '../analytics/competitor-media';
import { readCompetitor, UnreadableAccountError } from '../analytics/competitor-read';
import { competitorHandle, competitorService } from '../analytics/competitor.service';
import { planService } from '../billing/plan.service';
import { scorePosts, toPostFormat, outlierDetail, type PostScore } from './outliers';
import { copiesText, OwnVersionFormat, ownVersionInput, ownVersionTask } from './own-version';
import { isSensitive } from './sensitive';
import { cleanIdeas, type IdeaSourceItem } from './trend-ideas';
import { loadClient, type TrendClient } from './trend-client';
import { addIdea, loadPlannedTopics } from './trend.service';
import { cleanLink, dedupeKey, saveTrends } from './trend.store';

const TEXT_LENGTH = 160;
/** Of one workspace; each reads one account right away. */
const FOLLOWS_PER_HOUR = 40;

export const addAccountSchema = z.object({
  username: z
    .string()
    .trim()
    .max(191, 'The name is too long')
    .transform(competitorHandle)
    .refine(
      (handle) => /^[a-z0-9._]{1,30}$/.test(handle),
      'Enter the @name of an Instagram account, for example @brandname'
    ),
});

export const ownVersionSchema = z.object({
  accountId: z.string().min(1),
  reelId: z.string().min(1),
  /** False = "write it myself": no AI is asked. */
  ai: z.boolean().default(true),
});
export type OwnVersionBody = z.infer<typeof ownVersionSchema>;

type AccountRow = SocialCompetitor & { snapshots: CompetitorSnapshot[] };

function accountsWhere({ organizationId, customerId }: TrendClient) {
  return { organizationId, customerId, platform: 'instagram' };
}
const NEWEST_SNAPSHOT = { snapshots: { orderBy: { date: 'desc' as const }, take: 1 } };

/** The account's reels of the last `days` days, each against what is usual for the account. */
function reelsOf(account: AccountRow, now: Date, days: number): TrendReel[] {
  const media = parseCompetitorMedia(account.snapshots.at(0)?.recentMedia);
  const scores = scoresOf(media, now, days);
  const handle = competitorHandle(account.externalId);
  return media.flatMap((item): TrendReel[] => {
    const at = new Date(item.timestamp);
    const link = item.permalink ? cleanLink(item.permalink) : null;
    if (!isReel(item) || !link || Number.isNaN(at.getTime())) return [];
    const age = trendAge(at, now);
    if (now.getTime() - at.getTime() > days * 24 * 60 * 60 * 1000) return [];
    const score = scores.get(item.id);
    return [
      {
        id: item.id,
        accountId: account.id,
        handle,
        text: shorten(item.caption ?? '', TEXT_LENGTH) || null,
        link,
        thumbnailUrl: item.thumbnailUrl?.startsWith('https://') ? item.thumbnailUrl : null,
        date: at.toISOString(),
        ageDays: age.days,
        views: item.viewCount ?? null,
        likes: item.likesHidden ? null : item.likeCount,
        comments: item.commentsCount,
        multiple: score?.multiple ?? null,
        isClear: score?.isClear ?? false,
        detail: score ? outlierDetail('video', score) : null,
        isSensitive: isSensitive(item.caption),
      },
    ];
  });
}

/** The same rule as "Working for accounts you follow", so both say the same number. */
function scoresOf(
  media: readonly CompetitorMediaItem[],
  now: Date,
  days: number
): Map<string, PostScore> {
  const posts = media.map((item) => ({
    id: item.id,
    at: new Date(item.timestamp),
    format: toPostFormat(item.mediaType),
    likes: item.likeCount,
    comments: item.commentsCount,
  }));
  return new Map(scorePosts(posts, now, days).scores.map((score) => [score.id, score]));
}

/** 6 likes where 2 are usual is chance, so it never stands before a reel that clearly did better. */
function byMultiple(a: TrendReel, b: TrendReel): number {
  return (
    Number(b.isClear) - Number(a.isClear) ||
    (b.multiple ?? -1) - (a.multiple ?? -1) ||
    b.date.localeCompare(a.date)
  );
}

/** The item a draft or an idea hangs on. One the daily read made already is used as it is. */
async function ensureItem(
  { organizationId, customerId }: TrendClient,
  account: AccountRow,
  reel: TrendReel,
  original: string | null,
  score: PostScore | undefined,
  now: Date
) {
  const owner = { organizationId, customerId };
  const where = { dedupeKey: dedupeKey(owner, 'COMPETITOR', account.id, reel.link) };
  const known = await prisma.socialTrendItem.findUnique({ where });
  if (known) return known;
  await saveTrends(
    owner,
    'COMPETITOR',
    account.id,
    [
      {
        title: reel.text ?? `Reel of @${reel.handle} without a text`,
        link: reel.link,
        sourceName: `@${reel.handle}`,
        region: 'UNKNOWN',
        // The whole text, so that sensitive news further on is seen by the Topics list too.
        excerpt: original && original.length > TEXT_LENGTH ? original : null,
        date: new Date(reel.date),
        // Under the line it is no item of the "Working for accounts you follow" list.
        multiple: score?.isClear ? score.multiple : null,
        detail: reel.detail,
      },
    ],
    now
  );
  const item = await prisma.socialTrendItem.findUnique({ where });
  if (!item) throw new HttpError(500, 'The reel could not be saved. Try again.');
  return item;
}

function aiIsReady({ organizationId, customerId }: TrendClient): Promise<boolean> {
  return aiSettingsService
    .isTextConfigured({ organizationId, customerIds: [customerId] })
    .catch(() => false);
}

/** For the agency only: nothing of this may be shown in the client portal. */
export const trendReelsService = {
  /** Shows what the nightly read saved; never asks Instagram. */
  async list(scope: ClientScope, { older = false } = {}): Promise<TrendReelsResponse> {
    const client = await loadClient(scope);
    const [accounts, canRead, aiReady] = await Promise.all([
      prisma.socialCompetitor.findMany({
        where: accountsWhere(client),
        include: NEWEST_SNAPSHOT,
        orderBy: { createdAt: 'asc' },
      }),
      competitorService.canSync(client.organizationId),
      aiIsReady(client),
    ]);
    const now = new Date();
    const days = older ? TREND_MAX_DAYS : TREND_HIDDEN_DAYS;
    return {
      canRead,
      aiReady,
      accounts: accounts.map((account) => ({
        id: account.id,
        handle: competitorHandle(account.externalId),
        readAt: account.snapshots.at(0)?.date.toISOString() ?? null,
        problem: account.lastReadError,
      })),
      reels: accounts.flatMap((account) => reelsOf(account, now, days)).sort(byMultiple),
    };
  },

  /** Reads the account right away, so that a personal account is told while the form is open. */
  async addAccount(scope: ClientScope, username: string): Promise<{ note: string | null }> {
    const client = await loadClient(scope);
    const { organizationId, customerId } = client;
    const channel = await competitorService.syncChannel(organizationId, customerId);
    if (!channel) {
      throw new HttpError(
        400,
        'Connect one Instagram business or creator account first. Other accounts are read through it.'
      );
    }
    if (
      (await prisma.socialCompetitor.count({ where: accountsWhere(client) })) >= TREND_MAX_ACCOUNTS
    ) {
      throw new HttpError(
        400,
        `At most ${TREND_MAX_ACCOUNTS} accounts per client. Remove one first.`
      );
    }
    // Meta counts the requests of all workspaces together, and publishing needs them too.
    await assertRateLimitOf(
      `trends:follow:${organizationId}`,
      FOLLOWS_PER_HOUR,
      60 * 60,
      'Many accounts were added in the last hour. Try again later.'
    );
    const account = await competitorService.add(organizationId, customerId, {
      name: `@${username}`,
      externalId: username,
      platform: 'instagram',
    });
    try {
      await readCompetitor(account, channel);
      return { note: null };
    } catch (error) {
      if (error instanceof UnreadableAccountError) {
        await prisma.socialCompetitor.deleteMany({ where: { id: account.id, organizationId } });
        throw new HttpError(422, `${error.message} It was not added.`);
      }
      console.error(`[trends] account ${account.id} could not be read yet`, error);
      return {
        note: `@${username} was added. Instagram did not answer now, so it is read tonight.`,
      };
    }
  },

  /** The account goes off the "Instagram & Facebook" page of this client too. */
  async removeAccount(scope: ClientScope, id: string): Promise<void> {
    const client = await loadClient(scope);
    const { count } = await prisma.socialCompetitor.deleteMany({
      where: { ...accountsWhere(client), id },
    });
    if (count === 0) throw new HttpError(404, 'Account not found');
  },

  /**
   * "Make our own version": a new idea for the client from the format of a reel. The original's
   * text, picture and video are never part of it. Without AI only the item comes back.
   */
  async ownVersion(scope: ClientScope, body: OwnVersionBody): Promise<OwnVersion> {
    const client = await loadClient(scope);
    const account = await prisma.socialCompetitor.findFirst({
      where: { ...accountsWhere(client), id: body.accountId },
      include: NEWEST_SNAPSHOT,
    });
    if (!account) throw new HttpError(404, 'Account not found');
    const now = new Date();
    const media = parseCompetitorMedia(account.snapshots.at(0)?.recentMedia);
    const original = media.find((entry) => entry.id === body.reelId)?.caption ?? null;
    const reel = reelsOf(account, now, TREND_MAX_DAYS).find((entry) => entry.id === body.reelId);
    if (!reel) throw new HttpError(404, 'This reel is not there any more. Load the page again.');

    const useAi = body.ai && (await aiIsReady(client));
    if (useAi && isSensitive(original)) {
      throw new HttpError(
        422,
        'This reel reads like sensitive news, so the AI does not work with it.'
      );
    }
    const score = scoresOf(media, now, TREND_HIDDEN_DAYS).get(reel.id);
    const item = await ensureItem(client, account, reel, original, score, now);
    const version: OwnVersion = {
      item: {
        id: item.id,
        title: item.title,
        link: item.link,
        sourceName: item.sourceName,
        detail: reel.detail,
      },
      idea: null,
    };
    if (!useAi) return version;

    await planService.assertFeature(client.organizationId, 'ai');
    const [plannedTopics, brandKit, others] = await Promise.all([
      loadPlannedTopics(client, now),
      brandKitText(scope),
      prisma.socialCompetitor.findMany({
        where: { organizationId: client.organizationId, customerId: client.customerId },
        select: { name: true, externalId: true },
      }),
    ]);
    const answer = await askClaude({
      scope,
      feature: 'trend-own-version',
      schema: OwnVersionFormat,
      task: ownVersionTask(),
      input: ownVersionInput({
        clientName: client.name,
        reel: { ...reel, text: original },
        plannedTopics,
      }),
      effort: 'medium',
    });
    const source: IdeaSourceItem = {
      id: item.id,
      origin: 'COMPETITOR',
      kind: item.kind,
      region: item.region,
      title: item.title,
      excerpt: original,
      detail: reel.detail,
      sourceName: item.sourceName,
      ageDays: reel.ageDays,
    };
    const { ideas } = cleanIdeas(
      {
        fittingSearches: [],
        ideas: [
          {
            trendId: 'T1',
            hook: answer.hook,
            format: answer.format,
            caption: answer.caption,
            why: `Kind of opening: ${answer.hookType.replace(/[\s.]+$/, '')}. ${answer.whyItWorked}`,
            similarTopic: answer.similarTopic,
          },
        ],
      },
      {
        aliases: new Map([['T1', source]]),
        plannedTopics,
        known: brandKit,
        otherNames: others.flatMap(({ name, externalId }) => [name, competitorHandle(externalId)]),
      }
    );
    const idea = ideas.at(0);
    if (!idea || copiesText(original, `${idea.hook}\n${idea.caption}`)) {
      throw new HttpError(
        422,
        'What the AI wrote came too close to the original or had a fact nobody gave, so it was not kept. Try again, or write it yourself.'
      );
    }
    const stored = { ...idea, id: randomUUID() };
    await addIdea(client, stored);
    const shown: TrendIdea = {
      ...stored,
      itemTitle: item.title,
      itemLink: item.link,
      itemSource: item.sourceName,
      itemKind: item.kind,
    };
    return { ...version, idea: shown };
  },
};
