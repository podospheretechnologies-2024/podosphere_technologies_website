import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { dayIn } from '../../lib/portal-calendar';
import { WORKING_ON_CHANGE } from '../../config/portal-post-states';
import type { PortalPostState } from '../../types/portal-content';
import type { PortalSession } from '../approvals/approval.service';
import { CLIENT_VISIBLE_POSTS, clientView, groupsApprovedByClient } from './portal-post-visibility';

export type PortalGrowthContentItem = {
  id: string;
  title: string;
  stage: PortalPostState;
  publishDate: string;
  channel: string;
  provider: string;
  url: string | null;
  late: boolean;
};

export type PortalGrowthContentSummary = {
  since: string;
  until: string;
  timeZone: string;
  counts: Record<PortalPostState, number>;
  items: PortalGrowthContentItem[];
};

function postTitle(post: { title: string | null; content: string }): string {
  const raw =
    post.title?.trim() ||
    post.content
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  return (raw || 'Untitled post').slice(0, 90);
}

/**
 * Portal-safe content schedule for Growth desk: only posts the client may see, and no boost
 * budget/spend or staff notes.
 */
export const portalGrowthContentService = {
  async summary(
    session: Pick<PortalSession, 'organizationId' | 'customerId'>
  ): Promise<PortalGrowthContentSummary> {
    const now = Date.now();
    const since = new Date(now - 45 * 86_400_000);
    const until = new Date(now + 60 * 86_400_000);

    const [organization, posts] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: session.organizationId },
        select: { timeZone: true },
      }),
      prisma.socialPost.findMany({
        where: {
          organizationId: session.organizationId,
          customerId: session.customerId,
          deletedAt: null,
          ...CLIENT_VISIBLE_POSTS,
          parentPostId: null,
          publishDate: { gte: since, lte: until },
        },
        orderBy: { publishDate: 'asc' },
        take: 200,
        select: {
          id: true,
          group: true,
          state: true,
          approvalStep: true,
          error: true,
          settings: true,
          publishDate: true,
          title: true,
          content: true,
          releaseUrl: true,
          createdAt: true,
          integration: { select: { name: true, providerIdentifier: true } },
        },
      }),
    ]);
    const timeZone = resolveTimeZone(organization?.timeZone);

    const approved = await groupsApprovedByClient(session, posts);

    const counts = {
      needs_you: 0,
      changes_asked: 0,
      approved: 0,
      planned: 0,
      delayed: 0,
      checking: 0,
      published: 0,
    };
    const items = clientView(posts, approved).map(
      ({ post, state, working }): PortalGrowthContentItem => {
        counts[state] += 1;
        return {
          id: post.id,
          title: working ? WORKING_ON_CHANGE : postTitle(post),
          stage: state,
          publishDate: post.publishDate.toISOString(),
          channel: post.integration.name,
          provider: post.integration.providerIdentifier,
          url: state === 'published' ? post.releaseUrl : null,
          late: state === 'needs_you' && post.publishDate.getTime() < now,
        };
      }
    );

    return {
      since: dayIn(timeZone, since),
      until: dayIn(timeZone, until),
      timeZone,
      counts,
      items,
    };
  },
};
