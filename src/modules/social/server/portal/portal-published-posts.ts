import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { PUBLISHED_POST_TYPE_VALUES } from '../../config/published-posts';
import { dayIn } from '../../lib/portal-calendar';
import type { PortalSession } from '../approvals/approval.service';

/** A post can go live a little before or after the moment it was planned for. */
const PUBLISH_DRIFT_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * Posts that went live on the client's channels since `since`. The sync saves one row per channel;
 * here a post on Instagram and Facebook is one post. Posts made in this app are known by their
 * group, others by the same text on the same day.
 */
export async function countPublishedPosts(
  session: Pick<PortalSession, 'organizationId' | 'customerId'>,
  integrationIds: string[],
  since: Date,
  timeZone: string
): Promise<number> {
  if (integrationIds.length === 0) return 0;
  const [live, own] = await Promise.all([
    prisma.socialExternalPost.findMany({
      where: {
        integrationId: { in: integrationIds },
        type: { in: PUBLISHED_POST_TYPE_VALUES },
        publishedAt: { gte: since },
      },
      select: {
        integrationId: true,
        externalId: true,
        permalink: true,
        caption: true,
        publishedAt: true,
      },
    }),
    prisma.socialPost.findMany({
      where: {
        organizationId: session.organizationId,
        customerId: session.customerId,
        deletedAt: null,
        state: 'PUBLISHED',
        releaseId: { not: null },
        publishDate: { gte: new Date(since.getTime() - PUBLISH_DRIFT_MS) },
      },
      select: { group: true, integrationId: true, releaseId: true },
    }),
  ]);

  const groupOf = new Map(own.map((row) => [`${row.integrationId}:${row.releaseId}`, row.group]));
  const rows = live.map((row) => {
    // Facebook gives a video's own id when we publish; after the sync it is only in the link.
    const ids = [row.externalId, ...(row.permalink?.split(/[/?&=]/) ?? [])];
    const group = ids.map((id) => groupOf.get(`${row.integrationId}:${id}`)).find(Boolean);
    const caption = row.caption?.replace(/\s+/g, ' ').trim();
    const text = caption ? `${dayIn(timeZone, row.publishedAt)} ${caption}` : null;
    return { ...row, group, text };
  });
  const groupByText = new Map(
    rows.flatMap(({ group, text }) => (group && text ? [[text, group] as const] : []))
  );

  // Two posts with the same text on one channel stay two posts.
  const perChannel = new Map<string, Map<string, number>>();
  for (const { integrationId, externalId, group, text } of rows) {
    const key =
      group ?? (text ? (groupByText.get(text) ?? text) : `${integrationId}:${externalId}`);
    const channels = perChannel.get(key) ?? new Map<string, number>();
    channels.set(integrationId, (channels.get(integrationId) ?? 0) + 1);
    perChannel.set(key, channels);
  }
  return [...perChannel.values()].reduce(
    (sum, channels) => sum + Math.max(...channels.values()),
    0
  );
}
