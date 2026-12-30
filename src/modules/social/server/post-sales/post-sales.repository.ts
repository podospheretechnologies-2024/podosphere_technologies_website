import 'server-only';
import type { Prisma, SocialSalesCode } from '@/generated/prisma/client';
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

/** Has the orders that changed since then read again, or from further back if that was asked before. */
function readAgain(
  store: { id: string } | { customerId: string },
  since: Date,
  db: Pick<Prisma.TransactionClient, 'socialShopifyStore'> = prisma
) {
  return db.socialShopifyStore.updateMany({
    where: {
      ...store,
      OR: [{ postSalesBackfillFrom: null }, { postSalesBackfillFrom: { gt: since } }],
    },
    data: { postSalesBackfillFrom: since },
  });
}

export const postSalesRepository = {
  readAgain,

  async addCode(
    client: { organizationId: string; customerId: string },
    { code, postGroup }: { code: string; postGroup: string },
    since: Date
  ): Promise<SocialSalesCode> {
    const { customerId } = client;
    const [row] = await prisma.$transaction([
      prisma.socialSalesCode.upsert({
        where: { customerId_code_postGroup: { customerId, code, postGroup } },
        update: { code, deletedAt: null, createdAt: new Date() },
        create: { ...client, code, postGroup },
      }),
      readAgain({ customerId }, since),
    ]);
    return row;
  },

  /** The code stops counting now; what else is known about its orders comes with the next read. */
  async removeCode({ id, customerId }: { id: string; customerId: string }, since: Date) {
    await prisma.$transaction([
      prisma.socialSalesCode.update({ where: { id }, data: { deletedAt: new Date() } }),
      ...releaseSales({ salesCodeId: id }),
      readAgain({ customerId }, since),
    ]);
  },

  /**
   * Run after these orders were saved: a code that was removed while they were being read may have
   * been written again.
   */
  async releaseRemovedCodes(
    { id: storeId, customerId }: { id: string; customerId: string },
    orderKeys: string[]
  ): Promise<void> {
    const removed = await prisma.socialSalesCode.findMany({
      where: { customerId, deletedAt: { not: null } },
      select: { id: true },
    });
    if (removed.length === 0) return;
    await prisma.$transaction(
      releaseSales({
        storeId,
        orderKey: { in: orderKeys },
        salesCodeId: { in: removed.map((code) => code.id) },
      })
    );
  },

  /**
   * Steps for the hard delete of a channel (data deletion requests), to run before its posts go.
   * The short links stay, because people still click them in posts on the platform, but they no
   * longer say which post they were in (`kind` keeps them out of the list of links made by hand).
   * The orders stay the store's, without the post.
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
        data: { postGroup: null, integrationId: null, trackKey: null },
      }),
    ];
  },

  /**
   * Another shop was connected to this client: the orders of the old one are not its sales, and
   * nobody agreed to tracked links in posts for the new one yet.
   */
  async dropOtherShops(customerId: string, shopDomain: string): Promise<void> {
    await prisma.$transaction([
      prisma.socialPostSale.deleteMany({
        where: { customerId, store: { shopDomain: { not: shopDomain } } },
      }),
      prisma.socialShopifyStore.updateMany({
        where: { customerId, shopDomain: { not: shopDomain } },
        data: { postLinkTracking: false },
      }),
    ]);
  },
};
