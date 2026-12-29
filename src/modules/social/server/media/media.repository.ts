import 'server-only';
import type { Prisma, SocialMedia, SocialMediaFormat } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import {
  scopeWhere,
  singleAssignedCustomerId,
  type ClientScope,
} from '@/shared/server/client-scope';
import { MEDIA_PAGE_SIZE } from '../../config/media';

interface ListMediaParams {
  scope: ClientScope;
  page: number;
  search?: string;
  format?: SocialMediaFormat;
}

/** The files of the client on screen and those the agency shares with every client. */
function usableWhere(scope: ClientScope): Prisma.SocialMediaWhereInput {
  const customerId = singleAssignedCustomerId(scope);
  if (!customerId) return scopeWhere(scope);
  return { organizationId: scope.organizationId, OR: [{ customerId }, { customerId: null }] };
}

/** Posts that show this file. */
const withFile = (id: string): Prisma.SocialPostWhereInput => ({
  OR: [
    { media: { array_contains: [{ id }] } },
    { settings: { path: '$.options.youtube.thumbnailMediaId', equals: id } },
  ],
});

export const mediaRepository = {
  async list({ scope, page, search, format }: ListMediaParams) {
    const where: Prisma.SocialMediaWhereInput = {
      ...usableWhere(scope),
      deletedAt: null,
      status: 'READY',
      ...(search ? { originalName: { contains: search } } : {}),
      ...(format ? { format } : {}),
    };

    const [total, results] = await prisma.$transaction([
      prisma.socialMedia.count({ where }),
      prisma.socialMedia.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * MEDIA_PAGE_SIZE,
        take: MEDIA_PAGE_SIZE,
      }),
    ]);

    return { total, results };
  },

  create(data: Prisma.SocialMediaUncheckedCreateInput): Promise<SocialMedia> {
    return prisma.socialMedia.create({ data });
  },

  update(id: string, data: Prisma.SocialMediaUncheckedUpdateInput): Promise<SocialMedia> {
    return prisma.socialMedia.update({ where: { id }, data });
  },

  /** To delete a file. A shared file is only the client's to use: see findUsable. */
  findById(scope: ClientScope, id: string): Promise<SocialMedia | null> {
    return prisma.socialMedia.findFirst({
      where: { id, ...scopeWhere(scope), deletedAt: null },
    });
  },

  findUsable(scope: ClientScope, id: string): Promise<SocialMedia | null> {
    return prisma.socialMedia.findFirst({ where: { id, ...usableWhere(scope), deletedAt: null } });
  },

  /** The file behind an address like `/api/social/media/files/…`, when the client may use it. */
  findUsableByPath(scope: ClientScope, path: string): Promise<SocialMedia | null> {
    return prisma.socialMedia.findFirst({
      where: { path, type: 'IMAGE', deletedAt: null, ...usableWhere(scope) },
    });
  },

  /** Posts that still have to go out with this file, the earliest first. One entry per post. */
  listWaitingPosts(organizationId: string, id: string): Promise<{ publishDate: Date }[]> {
    return prisma.socialPost.findMany({
      where: {
        organizationId,
        deletedAt: null,
        state: { not: 'PUBLISHED' },
        ...withFile(id),
      },
      orderBy: { publishDate: 'asc' },
      distinct: ['group'],
      select: { publishDate: true },
    });
  },

  /** Which of these files stand in a post, whether it went out or not. */
  async usedInPosts(organizationId: string, ids: readonly string[]): Promise<string[]> {
    const posts = await Promise.all(
      ids.map((id) =>
        prisma.socialPost.findFirst({
          where: { organizationId, deletedAt: null, ...withFile(id) },
          select: { id: true },
        })
      )
    );
    return ids.filter((_, index) => posts[index]);
  },

  /** Org-wide by id (workers / publish). Prefer findById(scope) for request paths. */
  findManyByIds(organizationId: string, ids: string[]): Promise<SocialMedia[]> {
    return prisma.socialMedia.findMany({
      where: { id: { in: ids }, organizationId, deletedAt: null, status: 'READY' },
    });
  },

  findEvenDeleted(organizationId: string, id: string): Promise<SocialMedia | null> {
    return prisma.socialMedia.findFirst({ where: { id, organizationId } });
  },

  softDelete(id: string): Promise<SocialMedia> {
    return prisma.socialMedia.update({ where: { id }, data: { deletedAt: new Date() } });
  },
};
