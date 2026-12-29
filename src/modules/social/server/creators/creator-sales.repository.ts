import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { ORDER_HISTORY_DAYS } from '../post-sales/post-sales.query';
import type { CodeOfCreator, CreatorContext } from './creator-match';

/** The creator's side of the orders in `social_post_sales`: its three columns and nothing else. */

type Client = { organizationId: string; customerId: string };

export const NO_CREATOR = { creatorCollabId: null, creatorMatch: null, creatorCodeId: null };

/** Lets these orders go. What the post got stays. */
export function releaseCreatorSales(
  db: Pick<Prisma.TransactionClient, 'socialPostSale'>,
  where: Prisma.SocialPostSaleWhereInput
) {
  return db.socialPostSale.updateMany({ where, data: NO_CREATOR });
}

/** From when orders have to be read again for a code with this start; null when none can have it yet. */
export function creatorReadFrom(startsAt: Date, now = new Date()): Date | null {
  if (startsAt > now) return null;
  const oldest = new Date(now.getTime() - ORDER_HISTORY_DAYS * 24 * 60 * 60 * 1000);
  return startsAt > oldest ? startsAt : oldest;
}

export const creatorSalesRepository = {
  /** Codes and link keys of this one client. */
  async loadContext({ organizationId, customerId }: Client): Promise<CreatorContext> {
    const own = { organizationId, customerId };
    const [codeRows, linkRows, collabs] = await Promise.all([
      prisma.socialCreatorCode.findMany({ where: own }),
      prisma.socialShortLink.findMany({
        where: { ...own, kind: 'creator', trackKey: { not: null }, deletedAt: null },
        select: { id: true, trackKey: true },
      }),
      prisma.socialCreatorCollab.findMany({
        where: { ...own, shortLinkId: { not: null } },
        select: { id: true, shortLinkId: true },
      }),
    ]);
    const collabOf = new Map(collabs.map((collab) => [collab.shortLinkId, collab.id]));
    return {
      codes: new Map<string, CodeOfCreator>(
        codeRows.map(({ id, collabId, code, startsAt }) => [code, { id, collabId, startsAt }])
      ),
      links: new Map(
        linkRows.flatMap(({ id, trackKey }) => {
          const collabId = collabOf.get(id);
          return collabId ? [[trackKey!, collabId] as const] : [];
        })
      ),
    };
  },

  /**
   * Run after these orders were saved: a code or a collaboration that was removed while they were
   * being read may have been written again.
   */
  async releaseGone(
    { id: storeId, organizationId, customerId }: Client & { id: string },
    orderKeys: string[],
    { codes, links }: CreatorContext
  ): Promise<void> {
    if (codes.size + links.size === 0) return;
    const own = { organizationId, customerId };
    const [codeRows, collabRows] = await Promise.all([
      prisma.socialCreatorCode.findMany({ where: own, select: { id: true } }),
      prisma.socialCreatorCollab.findMany({ where: own, select: { id: true } }),
    ]);
    const codeIds = new Set(codeRows.map((row) => row.id));
    const collabIds = new Set(collabRows.map((row) => row.id));
    const goneCodes = [...codes.values()].map((row) => row.id).filter((id) => !codeIds.has(id));
    const goneCollabs = [...links.values()].filter((id) => !collabIds.has(id));
    if (goneCodes.length + goneCollabs.length === 0) return;
    await releaseCreatorSales(prisma, {
      storeId,
      orderKey: { in: orderKeys },
      OR: [{ creatorCodeId: { in: goneCodes } }, { creatorCollabId: { in: goneCollabs } }],
    });
  },

  /**
   * The first moment orders have to be read again because codes changed during a read; null when
   * none did.
   */
  async changedSince(
    { organizationId, customerId }: Client,
    startedAt: Date,
    { codes }: CreatorContext
  ): Promise<Date | null> {
    const rows = await prisma.socialCreatorCode.findMany({
      where: { organizationId, customerId },
      select: { id: true, startsAt: true, createdAt: true },
    });
    const ids = new Set(rows.map((row) => row.id));
    const starts = [
      ...rows.filter((row) => row.createdAt >= startedAt),
      ...[...codes.values()].filter((row) => !ids.has(row.id)),
    ].flatMap((row) => creatorReadFrom(row.startsAt) ?? []);
    return starts.length ? new Date(Math.min(...starts.map((date) => date.getTime()))) : null;
  },
};
