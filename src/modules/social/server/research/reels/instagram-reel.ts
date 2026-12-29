import 'server-only';
import type { SocialCompetitor, SocialExternalPost } from '@/generated/prisma/client';
import { decrypt } from '@/shared/lib/crypto';
import { getServerEnv } from '@/shared/lib/env';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { cleanReelLink, reelCode } from '../../../lib/research-reels';
import type { ReelChoice } from '../../../types/research';
import { shorten } from '../../ai/weekly-plan.learning';
import type { TeamTenant } from '../../ai-team/team-jobs';
import { isReel, parseCompetitorMedia } from '../../analytics/competitor-media';
import { unreadableMessage } from '../../analytics/competitor-read';
import { competitorHandle, competitorService } from '../../analytics/competitor.service';
import {
  GraphApiError,
  graphGet,
  type GraphConfig,
} from '../../integrations/providers/meta/graph-client';

/** Meta also leaves the video out when its owner switched downloads off or the music has a licence. */
export const NO_VIDEO_GIVEN =
  'Instagram does not give the video of this reel. Save it from your phone and choose the file here.';

const OWN_REELS = 40;
const REELS_PER_ACCOUNT = 20;
const TEXT_LENGTH = 160;
const GRAPH_TIMEOUT_MS = 20 * 1000;
const PAGE_SIZE = 25;
/** The list holds the newest 50 posts of an account; new ones may have come before them. */
const MAX_PAGES = 4;

/** What is known of a reel before its video is asked for. */
export interface KnownReel extends Omit<ReelChoice, 'text'> {
  caption: string | null;
  source:
    | { origin: 'OWN'; mediaId: string; integrationId: string }
    | { origin: 'COMPETITOR'; mediaId: string; username: string };
}

type OwnPost = Pick<
  SocialExternalPost,
  | 'id'
  | 'integrationId'
  | 'externalId'
  | 'caption'
  | 'permalink'
  | 'thumbnailUrl'
  | 'publishedAt'
  | 'likes'
  | 'comments'
  | 'videoViews'
>;

const pictureUrl = (url: string | null) => (url?.startsWith('https://') ? url : null);

function ownReel(post: OwnPost, handle: string): KnownReel | null {
  const link = cleanReelLink(post.permalink ?? '');
  if (!link) return null;
  return {
    key: `own:${post.id}`,
    origin: 'OWN',
    handle,
    link,
    caption: post.caption,
    thumbnailUrl: pictureUrl(post.thumbnailUrl),
    date: post.publishedAt.toISOString(),
    numbers: { views: post.videoViews, likes: post.likes, comments: post.comments },
    source: { origin: 'OWN', mediaId: post.externalId, integrationId: post.integrationId },
  };
}

type Account = Pick<SocialCompetitor, 'id' | 'externalId'> & {
  snapshots: { recentMedia: Parameters<typeof parseCompetitorMedia>[0] }[];
};

function accountReels(account: Account): KnownReel[] {
  const username = competitorHandle(account.externalId);
  return parseCompetitorMedia(account.snapshots.at(0)?.recentMedia).flatMap((item) => {
    const link = cleanReelLink(item.permalink ?? '');
    const at = new Date(item.timestamp);
    if (!isReel(item) || !link || Number.isNaN(at.getTime())) return [];
    return [
      {
        key: `competitor:${account.id}:${item.id}`,
        origin: 'COMPETITOR' as const,
        handle: `@${username}`,
        link,
        caption: item.caption,
        thumbnailUrl: pictureUrl(item.thumbnailUrl),
        date: at.toISOString(),
        numbers: {
          views: item.viewCount ?? null,
          likes: item.likesHidden ? null : item.likeCount,
          comments: item.commentsCount,
        },
        source: { origin: 'COMPETITOR' as const, mediaId: item.id, username },
      },
    ];
  });
}

/** All from what the app saved already; nothing is asked of Instagram for the list. */
export async function loadKnownReels({
  organizationId,
  customerId,
}: TeamTenant): Promise<KnownReel[]> {
  const [channels, accounts] = await Promise.all([
    prisma.socialIntegration.findMany({
      where: { organizationId, customerId, providerIdentifier: 'instagram', deletedAt: null },
      select: { id: true, name: true, username: true },
    }),
    prisma.socialCompetitor.findMany({
      where: { organizationId, customerId, platform: 'instagram' },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        externalId: true,
        snapshots: { orderBy: { date: 'desc' }, take: 1, select: { recentMedia: true } },
      },
    }),
  ]);
  const handles = new Map(
    channels.map(({ id, username, name }) => [id, username ? `@${username}` : name])
  );
  const posts = channels.length
    ? await prisma.socialExternalPost.findMany({
        where: {
          integrationId: { in: [...handles.keys()] },
          type: { in: ['video', 'reels', 'reel'] },
          permalink: { not: null },
        },
        orderBy: { publishedAt: 'desc' },
        take: OWN_REELS,
      })
    : [];
  return [
    ...posts.flatMap((post) => ownReel(post, handles.get(post.integrationId) ?? '') ?? []),
    ...accounts.flatMap((account) =>
      accountReels(account)
        .sort((one, two) => two.date.localeCompare(one.date))
        .slice(0, REELS_PER_ACCOUNT)
    ),
  ];
}

export function toChoice({ caption, key, origin, handle, link, ...rest }: KnownReel): ReelChoice {
  const { thumbnailUrl, date, numbers } = rest;
  const text = shorten(caption ?? '', TEXT_LENGTH) || null;
  return { key, origin, handle, text, link, thumbnailUrl, date, numbers };
}

export function findByLink(reels: readonly KnownReel[], link: string): KnownReel | null {
  const code = reelCode(link);
  return (code && reels.find((reel) => reelCode(reel.link) === code)) || null;
}

function graphConfig(): GraphConfig {
  const { META_GRAPH_VERSION, META_APP_SECRET } = getServerEnv();
  return { version: META_GRAPH_VERSION, appSecret: META_APP_SECRET };
}

function ask<T>(path: string, accessToken: string, fields: string): Promise<T> {
  return graphGet<T>(
    graphConfig(),
    path,
    decrypt(accessToken),
    { fields },
    AbortSignal.timeout(GRAPH_TIMEOUT_MS)
  );
}

interface DiscoveryPage {
  business_discovery?: {
    media?: {
      data?: { id?: string; permalink?: string; media_url?: string }[];
      paging?: { cursors?: { after?: string } };
    };
  };
}

async function askOwn(
  { organizationId, customerId }: TeamTenant,
  source: { mediaId: string; integrationId: string }
): Promise<string | null> {
  const channel = await prisma.socialIntegration.findFirst({
    where: { id: source.integrationId, organizationId, customerId, deletedAt: null },
    select: { accessToken: true },
  });
  if (!channel) throw new HttpError(404, 'This Instagram channel is not connected any more.');
  const media = await ask<{ media_url?: string }>(
    source.mediaId,
    channel.accessToken,
    'id,media_url'
  );
  return media.media_url ?? null;
}

/** An account of others is only read through Business Discovery, which gives its posts page by page. */
async function askAccount(
  { organizationId, customerId }: TeamTenant,
  reel: KnownReel,
  { mediaId, username }: { mediaId: string; username: string }
): Promise<string | null> {
  const channel = await competitorService.syncChannel(organizationId, customerId);
  if (!channel) {
    throw new HttpError(
      422,
      'Connect an Instagram business or creator account first, or choose the video file here.'
    );
  }
  const name = username.replace(/[^a-zA-Z0-9._]/g, '');
  let after = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { business_discovery: account } = await ask<DiscoveryPage>(
      channel.internalId,
      channel.accessToken,
      `business_discovery.username(${name}){media${after && `.after(${after})`}.limit(${PAGE_SIZE}){id,permalink,media_url}}`
    );
    const media = account?.media?.data ?? [];
    const found = media.find(
      ({ id, permalink }) =>
        id === mediaId || (permalink && reelCode(permalink) === reelCode(reel.link))
    );
    if (found) return found.media_url ?? null;
    after = (account?.media?.paging?.cursors?.after ?? '').replace(/[^\w=+/-]/g, '');
    if (media.length === 0 || !after) break;
  }
  return null;
}

function inWords(error: unknown, reel: KnownReel): HttpError {
  if (error instanceof HttpError) return error;
  console.error('[reels] instagram did not give a reel', error);
  if (error instanceof GraphApiError) {
    if (error.isAuthError) {
      return new HttpError(
        422,
        'The Instagram channel has to be connected again. Do that under Connect accounts, or choose the video file here.'
      );
    }
    if (error.code === 110 || error.subcode === 2207013) {
      return new HttpError(422, unreadableMessage(reel.handle.replace(/^@/, '')));
    }
    // Deleted, or hidden from apps.
    if (error.code === 100 || error.isPermissionError) return new HttpError(422, NO_VIDEO_GIVEN);
  }
  return new HttpError(
    502,
    'Instagram did not answer. Try again in a few minutes, or choose the video file here.'
  );
}

/** Asks Meta for the video of this one reel, now: such an address works only for a short while. */
export async function reelVideoUrl(tenant: TeamTenant, reel: KnownReel): Promise<string> {
  const { source } = reel;
  let url: string | null;
  try {
    url =
      source.origin === 'OWN'
        ? await askOwn(tenant, source)
        : await askAccount(tenant, reel, source);
  } catch (error) {
    throw inWords(error, reel);
  }
  if (!url) throw new HttpError(422, NO_VIDEO_GIVEN);
  return url;
}

// --------------------------------------------------------------------------------- download

const DOWNLOAD_TIMEOUT_MS = 2 * 60 * 1000;
const MAX_REDIRECTS = 3;
const META_HOSTS = ['cdninstagram.com', 'fbcdn.net'];

export function isMetaVideoUrl(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname, port, username, password } = new URL(address);
  return (
    protocol === 'https:' &&
    !port &&
    !username &&
    !password &&
    META_HOSTS.some((host) => hostname.endsWith(`.${host}`))
  );
}

/** Opens a video on Meta's own servers. Any other address is refused, also after a redirect. */
export async function openMetaVideo(
  address: string
): Promise<{ body: ReadableStream<Uint8Array>; size: number | undefined }> {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  let url = address;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isMetaVideoUrl(url)) {
      console.error('[reels] a video address is not one of Meta', new URL(url, address).hostname);
      break;
    }
    const response = await fetch(url, { signal, redirect: 'manual', cache: 'no-store' }).catch(
      (error) => {
        console.error('[reels] a video could not be loaded', error);
        return null;
      }
    );
    const next = response && response.status >= 300 && response.status < 400;
    if (next && response.headers.get('location')) {
      await response.body?.cancel();
      url = new URL(response.headers.get('location')!, url).href;
      continue;
    }
    if (!response?.ok || !response.body) break;
    return {
      body: response.body,
      size: Number(response.headers.get('content-length')) || undefined,
    };
  }
  throw new HttpError(
    502,
    'The video could not be loaded from Instagram. Try again, or choose the video file here.'
  );
}
