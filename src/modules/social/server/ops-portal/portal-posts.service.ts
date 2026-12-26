import 'server-only';
import type { SocialApprovalStep, SocialPostState } from '@/generated/prisma/client';
import { resolveTimeZone, zonedDayRange } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';

export const PORTAL_POSTS_PER_SIDE = 100;
const PREVIEW_LENGTH = 200;

export type PortalPostStatus =
  'scheduled' | 'internal_review' | 'client_review' | 'published' | 'failed';

/** Drafts are filtered out by the query, so what is left of DRAFT is waiting for an approval. */
function statusOf(post: {
  state: SocialPostState;
  approvalStep: SocialApprovalStep | null;
}): PortalPostStatus {
  if (post.state === 'PUBLISHED') return 'published';
  if (post.state === 'ERROR') return 'failed';
  if (post.state === 'QUEUE') return 'scheduled';
  return post.approvalStep === 'CLIENT' ? 'client_review' : 'internal_review';
}

/** Some providers store the platform's home page when it gives no post link. That is not a permalink. */
function postLink(...candidates: (string | null | undefined)[]): string | null {
  for (const candidate of candidates) {
    if (!candidate || !URL.canParse(candidate)) continue;
    const url = new URL(candidate);
    if (['http:', 'https:'].includes(url.protocol) && url.pathname !== '/') return candidate;
  }
  return null;
}

export const portalPostsService = {
  async forClient(organizationId: string, customerId: string, from: string, to: string) {
    const customer = await prisma.socialCustomer.findFirst({
      where: { id: customerId, organizationId, deletedAt: null, opsPortalClientId: { not: null } },
      select: { organization: { select: { timeZone: true } } },
    });
    if (!customer) throw new HttpError(404, 'Client not found');

    const range = zonedDayRange(from, to, resolveTimeZone(customer.organization.timeZone));
    const now = new Date();
    /** Each side has its own limit and keeps what is nearest to now: a busy week never hides what is coming. */
    const find = (publishDate: { gte: Date; lt: Date }, order: 'asc' | 'desc') =>
      prisma.socialPost.findMany({
        where: {
          organizationId,
          deletedAt: null,
          parentPostId: null,
          publishDate,
          integration: { organizationId, deletedAt: null },
          AND: [
            // The post's own client decides; the channel's client only when the post has none.
            { OR: [{ customerId }, { customerId: null, integration: { customerId } }] },
            {
              OR: [
                { state: { in: ['QUEUE', 'PUBLISHED', 'ERROR'] } },
                { state: 'DRAFT', approvalStep: { in: ['INTERNAL', 'CLIENT'] } },
              ],
            },
          ],
        },
        orderBy: [{ publishDate: order }, { id: order }],
        take: PORTAL_POSTS_PER_SIDE + 1,
        select: {
          id: true,
          group: true,
          state: true,
          approvalStep: true,
          publishDate: true,
          content: true,
          releaseId: true,
          releaseUrl: true,
          integrationId: true,
          integration: { select: { providerIdentifier: true, name: true } },
        },
      });
    const [past, upcoming] = await Promise.all([
      find({ gte: range.gte, lt: now < range.lt ? now : range.lt }, 'desc'),
      find({ gte: now > range.gte ? now : range.gte, lt: range.lt }, 'asc'),
    ]);
    const posts = [
      ...past.slice(0, PORTAL_POSTS_PER_SIDE).reverse(),
      ...upcoming.slice(0, PORTAL_POSTS_PER_SIDE),
    ];

    // The insights sync stores what it finds on the platform under the id publishing got back.
    const keyOf = (integrationId: string, externalId: string) => `${integrationId}:${externalId}`;
    const released = posts.flatMap(({ state, integrationId, releaseId }) =>
      state === 'PUBLISHED' && releaseId ? [{ integrationId, externalId: releaseId }] : []
    );
    const live = released.length
      ? await prisma.socialExternalPost.findMany({
          where: {
            integrationId: { in: [...new Set(released.map((row) => row.integrationId))] },
            externalId: { in: released.map((row) => row.externalId) },
          },
          select: { integrationId: true, externalId: true, publishedAt: true, permalink: true },
        })
      : [];
    const liveByKey = new Map(live.map((row) => [keyOf(row.integrationId, row.externalId), row]));

    return {
      customerId,
      from,
      to,
      posts: posts.map((post) => {
        const isLive = post.state === 'PUBLISHED';
        const onPlatform =
          isLive && post.releaseId
            ? liveByKey.get(keyOf(post.integrationId, post.releaseId))
            : undefined;
        return {
          id: post.id,
          group: post.group,
          status: statusOf(post),
          publishAt: post.publishDate.toISOString(),
          publishedAt: onPlatform?.publishedAt.toISOString() ?? null,
          channel: { provider: post.integration.providerIdentifier, name: post.integration.name },
          contentPreview: Array.from(post.content).slice(0, PREVIEW_LENGTH).join(''),
          permalink: isLive ? postLink(onPlatform?.permalink, post.releaseUrl) : null,
        };
      }),
      truncated: [past, upcoming].some((side) => side.length > PORTAL_POSTS_PER_SIDE),
    };
  },
};
