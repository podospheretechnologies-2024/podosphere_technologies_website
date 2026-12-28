import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { resolveTimeZone } from '@/shared/lib/metric-window';
import { channelNames, dayIn } from '../../lib/portal-calendar';
import { WORKING_ON_CHANGE } from '../../config/portal-post-states';
import type { PortalPostState } from '../../types/portal-content';
import type { PortalSession } from '../approvals/approval.service';
import {
  CLIENT_VISIBLE_POSTS,
  clientView,
  groupsApprovedByClient,
  type ClientView,
} from './portal-post-visibility';

export type PortalGrowthContentItem = {
  id: string;
  title: string;
  stage: PortalPostState;
  publishDate: string;
  /** Every channel it goes out on, e.g. "Instagram, Facebook". */
  channel: string;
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

/** What needs the client comes first, then what is coming, then what is done, newest first. */
const STAGE_ORDER: PortalPostState[] = ['needs_you', 'delayed', 'checking', 'changes_asked'];

function byUse(a: PortalGrowthContentItem, b: PortalGrowthContentItem): number {
  const rank = ({ stage }: PortalGrowthContentItem) => {
    if (stage === 'published') return STAGE_ORDER.length + 1;
    const at = STAGE_ORDER.indexOf(stage);
    return at === -1 ? STAGE_ORDER.length : at;
  };
  const later = a.publishDate.localeCompare(b.publishDate);
  return rank(a) - rank(b) || (a.stage === 'published' ? -later : later);
}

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
 * budget/spend or staff notes. One item per post, like the client's calendar: channels in different
 * states (one live, one not yet) become separate items.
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
          parentPostId: null,
          AND: [
            CLIENT_VISIBLE_POSTS,
            {
              OR: [
                { publishDate: { gte: since, lte: until } },
                // Whatever waits for the client counts, as on the Overview, also when it is old.
                { state: 'DRAFT', approvalStep: 'CLIENT' },
              ],
            },
          ],
        },
        orderBy: { publishDate: 'asc' },
        // One row per channel.
        take: 1000,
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
    const byPost = new Map<string, ClientView<(typeof posts)[number]>[]>();
    for (const view of clientView(posts, approved)) {
      const id = `${view.post.group}:${view.state}`;
      byPost.set(id, [...(byPost.get(id) ?? []), view]);
    }
    const items = [...byPost].map(([id, channels]): PortalGrowthContentItem => {
      const { post, state, working } = channels[0]!;
      counts[state] += 1;
      return {
        id,
        title: working ? WORKING_ON_CHANGE : postTitle(post),
        stage: state,
        publishDate: post.publishDate.toISOString(),
        channel: channelNames(
          channels.map(({ post: { integration } }) => ({
            provider: integration.providerIdentifier,
            name: integration.name,
          }))
        ),
        url: state === 'published' ? post.releaseUrl : null,
        late: state === 'needs_you' && post.publishDate.getTime() < now,
      };
    });

    return {
      since: dayIn(timeZone, since),
      until: dayIn(timeZone, until),
      timeZone,
      counts,
      items: items.sort(byUse),
    };
  },
};
