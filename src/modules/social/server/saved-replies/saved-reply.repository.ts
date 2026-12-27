import 'server-only';
import type { Prisma, SocialSavedReply } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { isConcreteCustomerIds, scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import type { SaveSavedReplyBody } from './saved-reply.schema';

export const savedReplyRepository = {
  /** What the scope may use: with clients picked, their own replies and the ones for everyone. */
  list(scope: ClientScope): Promise<SocialSavedReply[]> {
    const { organizationId, customerIds } = scope;
    const where: Prisma.SocialSavedReplyWhereInput =
      isConcreteCustomerIds(customerIds) && customerIds.length > 0
        ? { organizationId, OR: [{ customerId: { in: customerIds } }, { customerId: null }] }
        : scopeWhere(scope);
    return prisma.socialSavedReply.findMany({
      where: { ...where, deletedAt: null },
      orderBy: [{ title: 'asc' }, { createdAt: 'asc' }],
    });
  },

  findById(scope: ClientScope, id: string): Promise<SocialSavedReply | null> {
    return prisma.socialSavedReply.findFirst({
      where: { id, ...scopeWhere(scope), deletedAt: null },
    });
  },

  create(
    organizationId: string,
    customerId: string | null,
    data: SaveSavedReplyBody
  ): Promise<SocialSavedReply> {
    return prisma.socialSavedReply.create({
      data: { organizationId, customerId, title: data.title, body: data.body },
    });
  },

  update(id: string, data: SaveSavedReplyBody): Promise<SocialSavedReply> {
    return prisma.socialSavedReply.update({
      where: { id },
      data: { title: data.title, body: data.body },
    });
  },

  softDelete(id: string): Promise<SocialSavedReply> {
    return prisma.socialSavedReply.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  },
};
