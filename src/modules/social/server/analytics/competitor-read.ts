import 'server-only';
import type { SocialCompetitor, SocialIntegration } from '@/generated/prisma/client';
import { decrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import {
  GraphApiError,
  graphCollectAll,
  graphGet,
  type GraphConfig,
  type GraphList,
} from '../integrations/providers/meta/graph-client';
import {
  softParseGraph,
  softParseGraphList,
} from '../integrations/providers/meta/graph-soft-parse';
import {
  competitorDiscoveryMediaSchema,
  competitorDiscoveryResponseSchema,
  type CompetitorDiscoveryMedia,
} from './analytics.graph.schema';
import {
  averageEngagementRate,
  competitorMediaToJson,
  type CompetitorMediaItem,
} from './competitor-media';
import { competitorHandle } from './competitor.service';

/** Nested business_discovery.media pages (~25 items each). */
const MEDIA_MAX_PAGES = 2;
const MEDIA_PAGE_LIMIT = 25;
const BASIC_FIELDS =
  'id,caption,like_count,comments_count,media_type,permalink,timestamp,media_url,thumbnail_url';
/** Views come only through Business Discovery, and only for reels. */
const REEL_FIELDS = `${BASIC_FIELDS},media_product_type,view_count`;

/** Instagram gives this account to no app, so trying again changes nothing. */
export class UnreadableAccountError extends Error {}

export function unreadableMessage(handle: string): string {
  return `Instagram does not let apps read @${handle}. It may be a personal account, have an age limit, or the name may be spelled differently. Only business and creator accounts can be read.`;
}

/**
 * Meta's answer for a name it does not give, whatever the reason. Its docs do not list the code, so
 * the words are looked at too.
 */
function isUnreadable(error: unknown): boolean {
  return (
    error instanceof GraphApiError &&
    (error.code === 110 ||
      error.subcode === 2207013 ||
      /invalid user id|user with username/i.test(`${error.message} ${error.userMessage ?? ''}`))
  );
}

function getGraphConfig(): GraphConfig {
  const { META_GRAPH_VERSION, META_APP_SECRET } = getServerEnv();
  return { version: META_GRAPH_VERSION, appSecret: META_APP_SECRET };
}

function mapMedia(rows: CompetitorDiscoveryMedia[]): CompetitorMediaItem[] {
  return rows.map((row) => ({
    id: row.id,
    caption: row.caption ?? null,
    likeCount: row.like_count ?? 0,
    likesHidden: row.like_count === null,
    commentsCount: row.comments_count,
    viewCount: row.view_count,
    mediaType: (row.media_type || 'IMAGE').toUpperCase(),
    productType: row.media_product_type?.toUpperCase() ?? null,
    permalink: row.permalink ?? null,
    timestamp: row.timestamp ?? '',
    thumbnailUrl: row.thumbnail_url ?? row.media_url ?? null,
  }));
}

async function discover(
  config: GraphConfig,
  integration: Pick<SocialIntegration, 'internalId'>,
  token: string,
  username: string
): Promise<unknown> {
  const ask = (fields: string) =>
    graphGet<unknown>(config, integration.internalId, token, {
      fields: `business_discovery.username(${username}){followers_count,media_count,media.limit(${MEDIA_PAGE_LIMIT}){${fields}}}`,
    });
  try {
    return await ask(REEL_FIELDS);
  } catch (error) {
    // A field that Meta does not know here refuses the whole request. The rest is still worth having.
    if (error instanceof GraphApiError && error.code === 100 && !isUnreadable(error)) {
      return ask(BASIC_FIELDS);
    }
    throw error;
  }
}

/**
 * Reads followers and the newest posts of a public business or creator account and saves them.
 * Throws `UnreadableAccountError` when Instagram does not give this account to apps.
 */
export async function readCompetitor(
  competitor: Pick<SocialCompetitor, 'id' | 'externalId'>,
  integration: Pick<SocialIntegration, 'internalId' | 'accessToken'>
): Promise<void> {
  const handle = competitorHandle(competitor.externalId);
  const username = handle.replace(/[^a-zA-Z0-9._]/g, '');
  const refuse = async () => {
    const message = unreadableMessage(handle);
    await prisma.socialCompetitor.updateMany({
      where: { id: competitor.id },
      data: { lastReadError: message },
    });
    return new UnreadableAccountError(message);
  };
  if (!username) throw await refuse();

  const config = getGraphConfig();
  const token = decrypt(integration.accessToken);
  let raw: unknown;
  try {
    raw = await discover(config, integration, token, username);
  } catch (error) {
    if (isUnreadable(error)) throw await refuse();
    throw error;
  }
  const discovery = softParseGraph(
    competitorDiscoveryResponseSchema,
    raw,
    `competitors.discovery:${username}`,
    { business_discovery: undefined }
  ).business_discovery;
  if (!discovery) throw await refuse();

  // Nested media cannot use graphGetAll path-style; first page comes from field expansion,
  // then graphCollectAll follows paging.next (same helper as graphGetAll).
  const firstPage: GraphList<unknown> = {
    data: discovery.media?.data ?? [],
    paging: discovery.media?.paging,
  };
  const rawMedia = await graphCollectAll(config, token, firstPage, { maxPages: MEDIA_MAX_PAGES });
  const recentMedia = mapMedia(
    softParseGraphList(competitorDiscoveryMediaSchema, rawMedia, `competitors.media:${username}`)
  );
  const followers = discovery.followers_count;
  await prisma.competitorSnapshot.create({
    data: {
      competitorId: competitor.id,
      followers,
      postsCount: discovery.media_count,
      engagementRate: averageEngagementRate(recentMedia, followers),
      recentMedia: competitorMediaToJson(recentMedia),
    },
  });
  await prisma.socialCompetitor.updateMany({
    where: { id: competitor.id, lastReadError: { not: null } },
    data: { lastReadError: null },
  });
}
