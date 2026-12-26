import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import type { InboxPlatform } from '../../config/inbox';
import type { InboxAutoPost } from '../../types/inbox';
import type { PostMedia } from '../../types/post';

/** How many recent posts a rule can be limited to. */
const RECENT = 30;
const TEXT_MAX = 90;

const firstWords = (text: string | null) =>
  Array.from((text ?? '').replace(/\s+/g, ' ').trim())
    .slice(0, TEXT_MAX)
    .join('');

const mediaOf = (value: unknown) => (Array.isArray(value) ? (value as PostMedia[]) : []);

/** A client's Instagram and Facebook accounts that receive comments. */
export function listAutoChannels(organizationId: string, customerId: string) {
  return prisma.socialIntegration.findMany({
    where: {
      organizationId,
      customerId,
      providerIdentifier: { in: ['instagram', 'facebook'] },
      deletedAt: null,
      disabled: false,
    },
    select: { id: true, providerIdentifier: true, name: true, refreshNeeded: true },
    orderBy: { createdAt: 'asc' },
  });
}

/**
 * The latest published posts of these accounts, newest first, plus the posts named in `alsoIds`
 * when they are older. The ids are the ones Meta names in its comment webhooks.
 *
 * The analytics sync reads them from Meta every two hours, also for posts made elsewhere. What was
 * published from here since then comes from our own posts.
 */
export async function listAutoPosts(
  channels: { id: string; providerIdentifier: string }[],
  alsoIds: string[] = []
): Promise<InboxAutoPost[]> {
  if (channels.length === 0) return [];
  const integrationId = { in: channels.map((channel) => channel.id) };
  const synced = { externalId: true, integrationId: true, caption: true, publishedAt: true };
  const [recent, older, own] = await Promise.all([
    prisma.socialExternalPost.findMany({
      where: { integrationId, type: { not: 'story' } },
      orderBy: { publishedAt: 'desc' },
      take: RECENT,
      select: { ...synced, thumbnailUrl: true },
    }),
    alsoIds.length === 0
      ? []
      : prisma.socialExternalPost.findMany({
          where: { integrationId, externalId: { in: alsoIds } },
          select: { ...synced, thumbnailUrl: true },
        }),
    prisma.socialPost.findMany({
      where: {
        integrationId,
        state: 'PUBLISHED',
        releaseId: { not: null },
        // Later items of a thread are published as comments.
        parentPostId: null,
        deletedAt: null,
      },
      orderBy: { publishDate: 'desc' },
      take: RECENT,
      select: {
        releaseId: true,
        integrationId: true,
        content: true,
        publishDate: true,
        media: true,
      },
    }),
  ]);

  const platforms = new Map(channels.map((row) => [row.id, row.providerIdentifier]));
  const posts = new Map<string, InboxAutoPost>();
  for (const row of own) {
    const externalId = row.releaseId;
    const platform = platforms.get(row.integrationId) as InboxPlatform;
    const media = mediaOf(row.media);
    if (!externalId || media.some((item) => item.format === 'story')) continue;
    // Facebook answers a video upload with the id of the video. Comments name the post around it,
    // and that id only comes with the sync.
    if (platform === 'facebook' && !externalId.includes('_')) continue;
    posts.set(externalId, {
      externalId,
      platform,
      publishedAt: row.publishDate.toISOString(),
      text: firstWords(row.content),
      thumbnailUrl: media.find((item) => item.type === 'image')?.url ?? null,
    });
  }
  for (const row of [...recent, ...older]) {
    posts.set(row.externalId, {
      externalId: row.externalId,
      platform: platforms.get(row.integrationId) as InboxPlatform,
      publishedAt: row.publishedAt.toISOString(),
      text: firstWords(row.caption),
      thumbnailUrl: row.thumbnailUrl ?? posts.get(row.externalId)?.thumbnailUrl ?? null,
    });
  }

  const newestFirst = [...posts.values()].sort((a, b) =>
    b.publishedAt.localeCompare(a.publishedAt)
  );
  return newestFirst.filter((post, index) => index < RECENT || alsoIds.includes(post.externalId));
}
