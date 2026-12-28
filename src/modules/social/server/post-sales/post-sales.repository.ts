import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';

/** What is left of the orders once their post, link or code no longer counts. */
function releaseSales(where: Prisma.SocialPostSaleWhereInput) {
  const nothing = { postGroup: null, integrationId: null, shortLinkId: null, salesCodeId: null };
  const release = (known: Prisma.SocialPostSaleWhereInput, match: string) =>
    prisma.socialPostSale.updateMany({
      where: { AND: [where, known] },
      data: { ...nothing, match },
    });
  return [
    release({ journeyKnown: false }, 'unknown'),
    release({ journeyKnown: true, channel: null }, 'other'),
    release({ journeyKnown: true, channel: { not: null } }, 'channel'),
  ];
}

export const postSalesRepository = {
  /** The code stops counting now; what else is known about its orders comes with the next read. */
  async removeCode(id: string, storeOf: { organizationId: string; customerId: string }) {
    await prisma.$transaction([
      prisma.socialSalesCode.update({ where: { id }, data: { deletedAt: new Date() } }),
      ...releaseSales({ salesCodeId: id }),
      prisma.socialShopifyStore.updateMany({
        where: storeOf,
        data: { postSalesSyncedAt: null },
      }),
    ]);
  },

  /**
   * Steps for the hard delete of a channel (data deletion requests), to run before its posts go.
   * The short links stay, because people still click them in posts on the platform, but they no
   * longer say which post they were in. The orders stay the store's, without the post.
   */
  async forgetChannel(integrationId: string): Promise<Prisma.PrismaPromise<unknown>[]> {
    const groups = await prisma.socialPost.findMany({
      where: { integrationId },
      select: { group: true },
      distinct: ['group'],
    });
    const elsewhere = await prisma.socialPost.findMany({
      where: {
        group: { in: groups.map((row) => row.group) },
        integrationId: { not: integrationId },
      },
      select: { group: true },
      distinct: ['group'],
    });
    const shared = new Set(elsewhere.map((row) => row.group));
    const gone = groups.map((row) => row.group).filter((group) => !shared.has(group));
    return [
      ...releaseSales({ OR: [{ integrationId }, { postGroup: { in: gone } }] }),
      prisma.socialSalesCode.deleteMany({ where: { postGroup: { in: gone } } }),
      prisma.socialShortLink.updateMany({
        where: { integrationId },
        data: { postGroup: null, integrationId: null, kind: null, trackKey: null },
      }),
    ];
  },

  /** Another shop was connected to this client: the orders of the old one are not its sales. */
  async dropOtherShops(customerId: string, shopDomain: string): Promise<void> {
    await prisma.socialPostSale.deleteMany({
      where: { customerId, store: { shopDomain: { not: shopDomain } } },
    });
  },
};
