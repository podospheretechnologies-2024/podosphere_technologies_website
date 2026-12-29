import 'server-only';
import type {
  Prisma,
  SocialApprovalStep,
  SocialCreationMethod,
  SocialPostState,
} from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import type { ClientScope } from '@/shared/server/client-scope';
import { customerIdFilter, scopeWhere } from '@/shared/server/client-scope';
import type { ChannelOptions } from '../../config/channel-options';
import { POSTS_PAGE_SIZE, type PostListFilter } from '../../config/posts';
import type { PostMedia } from '../../types/post';

const postInclude = {
  customer: { select: { clientApprovalSince: true } },
  integration: {
    select: {
      id: true,
      name: true,
      picture: true,
      providerIdentifier: true,
    },
  },
  tags: {
    where: { tag: { deletedAt: null } },
    select: { tag: { select: { id: true, name: true, color: true } } },
    orderBy: { tag: { name: 'asc' } },
  },
} satisfies Prisma.SocialPostInclude;

export interface CreateThreadData {
  integrationId: string;
  /** Stored on the root post only; published after the main post succeeds. */
  firstComment: string | null;
  values: { content: string; media: PostMedia[]; delay: number }[];
  /** Cleaned options of the channel, stored in the settings of the root post. */
  options?: ChannelOptions;
}

/** One row of a post as somebody saw it. */
export interface PostVersion {
  id: string;
  updatedAt: Date;
}

export interface CreateGroupData {
  organizationId: string;
  group: string;
  state: SocialPostState;
  publishDate: Date;
  /** Attached to the first post of every channel. */
  tagIds: string[];
  creationMethod: SocialCreationMethod;
  /** Review step to keep when a draft is edited; new posts have none. */
  approvalStep?: SocialApprovalStep | null;
  /**
   * When the rows this edit replaces were made, oldest first. Only for a post that keeps its plan:
   * a post is older than the client approval switch by this date.
   */
  createdAt?: Date[];
  /** Client notes to keep when a post is edited, by the client who wrote them. */
  clientNotes?: Map<string, Prisma.InputJsonValue[]>;
  /** Other settings to keep when a post is edited, by channel; they stay on its first post. */
  keptSettings?: Map<string, Record<string, Prisma.InputJsonValue>>;
  /** Notes for the picture or video, on the first post of every channel. Never published. */
  description?: string | null;
  threads: CreateThreadData[];
}

function listFilter(filter: PostListFilter): {
  where: Prisma.SocialPostWhereInput;
  orderBy: Prisma.SortOrder;
} {
  switch (filter) {
    case 'scheduled':
      return { where: { state: 'QUEUE' }, orderBy: 'asc' };
    case 'draft':
      return { where: { state: 'DRAFT' }, orderBy: 'asc' };
    // No date: a post keeps waiting, also when its planned time has passed.
    case 'with_client':
      return { where: { state: 'DRAFT', approvalStep: 'CLIENT' }, orderBy: 'asc' };
    case 'change_asked':
      return { where: { state: 'DRAFT', approvalStep: 'REJECTED' }, orderBy: 'asc' };
    case 'published':
      return { where: { state: 'PUBLISHED' }, orderBy: 'desc' };
    case 'error':
      return { where: { state: 'ERROR' }, orderBy: 'desc' };
    case 'all':
      return { where: { publishDate: { gte: new Date() } }, orderBy: 'asc' };
  }
}

// Each channel's thread is stored as a chain: the first post has no parent and
// every comment points at the item before it, which is the order it is published in.
async function createThreads(tx: Prisma.TransactionClient, data: CreateGroupData) {
  // A post belongs to the same client as its channel (PODO_SOCIAL_CLIENT_PLAN.md 4.2).
  const channels = await tx.socialIntegration.findMany({
    where: {
      organizationId: data.organizationId,
      id: { in: data.threads.map((t) => t.integrationId) },
    },
    select: { id: true, customerId: true },
  });
  const customerByIntegration = new Map(channels.map((c) => [c.id, c.customerId]));

  // Each client's notes go back on the first post of that same client, never on another's.
  const clientNotes = new Map(data.clientNotes);

  const createdAt = [...(data.createdAt ?? [])];
  for (const thread of data.threads) {
    const customerId = customerByIntegration.get(thread.integrationId) ?? null;
    let parentPostId: string | null = null;
    for (const value of thread.values) {
      const isRoot = parentPostId === null;
      const notes = customerId ? clientNotes.get(customerId) : undefined;
      const settings = {
        ...(isRoot ? data.keptSettings?.get(thread.integrationId) : undefined),
        ...(isRoot && thread.options ? { options: thread.options } : {}),
        ...(notes ? { clientNotes: notes } : {}),
      };
      const created: { id: string } = await tx.socialPost.create({
        data: {
          organizationId: data.organizationId,
          integrationId: thread.integrationId,
          customerId,
          group: data.group,
          state: data.state,
          approvalStep: data.approvalStep ?? null,
          publishDate: data.publishDate,
          content: value.content,
          firstComment: isRoot ? thread.firstComment : null,
          description: isRoot ? (data.description ?? null) : null,
          media: value.media as unknown as Prisma.InputJsonValue,
          delay: value.delay,
          creationMethod: data.creationMethod,
          createdAt: createdAt.shift(),
          ...(Object.keys(settings).length > 0
            ? { settings: settings as Prisma.InputJsonValue }
            : {}),
          parentPostId,
          tags:
            isRoot && data.tagIds.length > 0
              ? { create: data.tagIds.map((tagId) => ({ tagId })) }
              : undefined,
        },
        select: { id: true },
      });
      parentPostId = created.id;
      if (customerId) clientNotes.delete(customerId);
    }
  }
}

export const postRepository = {
  async list(
    scope: ClientScope,
    page: number,
    filter: PostListFilter,
    { integrationId, tagId }: { integrationId?: string; tagId?: string } = {}
  ) {
    const { organizationId, customerIds } = scope;
    const { where: filterWhere, orderBy } = listFilter(filter);
    const where: Prisma.SocialPostWhereInput = {
      organizationId,
      deletedAt: null,
      parentPostId: null,
      integration: {
        deletedAt: null,
        customerId: customerIdFilter(customerIds),
      },
      ...(integrationId ? { integrationId } : {}),
      ...(tagId ? { tags: { some: { tagId, tag: { deletedAt: null } } } } : {}),
      ...filterWhere,
    };

    const [total, results] = await prisma.$transaction([
      prisma.socialPost.count({ where }),
      prisma.socialPost.findMany({
        where,
        include: postInclude,
        orderBy: [{ publishDate: orderBy }, { createdAt: 'asc' }],
        skip: (page - 1) * POSTS_PAGE_SIZE,
        take: POSTS_PAGE_SIZE,
      }),
    ]);

    return { total, results };
  },

  async listRange(scope: ClientScope, start: Date, end: Date) {
    const { organizationId, customerIds } = scope;
    return prisma.socialPost.findMany({
      where: {
        organizationId,
        deletedAt: null,
        parentPostId: null,
        integration: {
          deletedAt: null,
          customerId: customerIdFilter(customerIds),
        },
        publishDate: { gte: start, lt: end },
      },
      include: postInclude,
      orderBy: [{ publishDate: 'asc' }, { createdAt: 'asc' }],
    });
  },

  // Failed posts go back to the queue; the error is cleared because it belongs
  // to the previous attempt.
  async reschedule(scope: ClientScope, group: string, publishDate: Date): Promise<void> {
    const where = { ...scopeWhere(scope), group, deletedAt: null };
    await prisma.$transaction([
      prisma.socialPost.updateMany({ where, data: { publishDate } }),
      prisma.socialPost.updateMany({
        where: { ...where, state: 'ERROR' },
        data: { state: 'QUEUE', error: null },
      }),
    ]);
  },

  async requeueFailed(scope: ClientScope, group: string, publishDate: Date): Promise<void> {
    await prisma.socialPost.updateMany({
      where: { ...scopeWhere(scope), group, deletedAt: null, state: 'ERROR' },
      data: { state: 'QUEUE', error: null, publishDate },
    });
  },

  // Number of comments (non-root posts) per group + channel.
  async countComments(organizationId: string, groups: string[]) {
    const counts = await prisma.socialPost.groupBy({
      by: ['group', 'integrationId'],
      where: {
        organizationId,
        group: { in: groups },
        deletedAt: null,
        parentPostId: { not: null },
      },
      _count: { _all: true },
    });
    return new Map(
      counts.map((count) => [`${count.group}:${count.integrationId}`, count._count._all])
    );
  },

  // Settings of the first posts of these groups: client notes are kept there.
  listRootSettings(organizationId: string, groups: string[]) {
    return prisma.socialPost.findMany({
      where: { organizationId, group: { in: groups }, deletedAt: null, parentPostId: null },
      select: { group: true, customerId: true, settings: true },
    });
  },

  async findTakenDates(
    organizationId: string,
    integrationIds: string[],
    start: Date,
    end: Date
  ): Promise<Date[]> {
    const posts = await prisma.socialPost.findMany({
      where: {
        organizationId,
        integrationId: { in: integrationIds },
        deletedAt: null,
        parentPostId: null,
        // A post waiting for the client goes out at its time once they say yes.
        OR: [{ state: { in: ['QUEUE', 'PUBLISHED'] } }, { state: 'DRAFT', approvalStep: 'CLIENT' }],
        publishDate: { gte: start, lt: end },
      },
      select: { publishDate: true },
    });
    return posts.map((post) => post.publishDate);
  },

  findGroup(scope: ClientScope, group: string) {
    return prisma.socialPost.findMany({
      where: { ...scopeWhere(scope), group, deletedAt: null },
      include: postInclude,
      orderBy: { createdAt: 'asc' },
    });
  },

  /** State and client of every row of a group, also the rows of other clients. */
  listGroupOwners(organizationId: string, group: string) {
    return prisma.socialPost.findMany({
      where: { organizationId, group, deletedAt: null },
      select: { customerId: true, state: true },
    });
  },

  createGroup(data: CreateGroupData): Promise<void> {
    return prisma.$transaction((tx) => createThreads(tx, data));
  },

  /** Creates many post groups in a single transaction (CSV bulk import). */
  createGroups(data: CreateGroupData[]): Promise<void> {
    return prisma.$transaction(async (tx) => {
      for (const group of data) {
        await createThreads(tx, group);
      }
    });
  },

  // Edits replace every row of the group in one transaction; the old rows are
  // soft deleted so nothing half-updated can ever be published.
  /** With `seen`, the rows are replaced only when they are still the ones that were read then. */
  replaceGroup(data: CreateGroupData, seen?: readonly PostVersion[]): Promise<void> {
    return prisma.$transaction(async (tx) => {
      const replaced = await tx.socialPost.updateMany({
        where: {
          organizationId: data.organizationId,
          group: data.group,
          deletedAt: null,
          ...(seen ? { OR: seen.map(({ id, updatedAt }) => ({ id, updatedAt })) } : {}),
        },
        data: { deletedAt: new Date() },
      });
      if (seen && replaced.count !== seen.length) {
        throw new HttpError(409, 'Somebody changed this post meanwhile. Open it again.');
      }
      await createThreads(tx, data);
    });
  },

  async softDeleteGroup(scope: ClientScope, group: string): Promise<number> {
    const { count } = await prisma.socialPost.updateMany({
      where: { ...scopeWhere(scope), group, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return count;
  },
};
