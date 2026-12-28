import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@/generated/prisma/client';
import { todayIn, zonedDayRange } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import { HttpError } from '@/shared/server/http-error';
import { campaignSlug } from '../../lib/campaign-slug';
import type { CreatorSearchHit, CreatorsPanel } from '../../types/creators';
import { dayToDate } from '../growth/growth-metrics';
import type { GrowthClient } from '../growth/growth-scope';
import { mediaRepository } from '../media/media.repository';
import { isStoreUrl } from '../post-sales/post-links';
import { postSalesRepository } from '../post-sales/post-sales.repository';
import { insertShortLink, shortUrlFor } from '../short-links/short-link.service';
import { creatorReadFrom, releaseCreatorSales } from './creator-sales.repository';
import { creatorStore, dayOf, loadCollabs, toCollab } from './creators.data';
import type {
  CreateCollabBody,
  CreateCreatorCodeBody,
  CreateDeliverableBody,
  UpdateCollabBody,
  UpdateCreatorBody,
  UpdateDeliverableBody,
} from './creators.schema';

const NOT_FOUND = 'This creator was not found for this client.';
const SEARCH_LIMIT = 10;
const LINK_SOURCE = 'creator';
const LINK_MEDIUM = 'influencer';

const ownOf = ({ organizationId, customerId }: GrowthClient) => ({ organizationId, customerId });

async function findCollab(gc: GrowthClient, id: string) {
  const collab = await prisma.socialCreatorCollab.findFirst({ where: { id, ...ownOf(gc) } });
  if (!collab) throw new HttpError(404, NOT_FOUND);
  return collab;
}

export async function findDeliverable(gc: GrowthClient, id: string) {
  const row = await prisma.socialCreatorDeliverable.findFirst({ where: { id, ...ownOf(gc) } });
  if (!row) throw new HttpError(404, 'This deliverable was not found.');
  return row;
}

const isTaken = (error: unknown) => (error as { code?: string } | null)?.code === 'P2002';

export const creatorsService = {
  /** Everything the tab shows for one client. */
  async panel(
    gc: GrowthClient,
    { canDraft, isAdmin }: { canDraft: boolean; isAdmin: boolean }
  ): Promise<Omit<CreatorsPanel, 'canEdit' | 'canApprove' | 'isAdmin'>> {
    const [{ store, currency, timeZone }, loaded] = await Promise.all([
      creatorStore(gc),
      loadCollabs(ownOf(gc)),
    ]);
    const creatorIds = [...new Set(loaded.records.map(({ creator }) => creator.id))];
    // Only for people who see every client anyway.
    const elsewhere =
      isAdmin && creatorIds.length
        ? await prisma.socialCreatorCollab.groupBy({
            by: ['creatorId', 'customerId'],
            where: {
              organizationId: gc.organizationId,
              creatorId: { in: creatorIds },
              customerId: { not: gc.customerId },
            },
          })
        : [];
    return {
      clientName: gc.customerName,
      store: {
        connected: Boolean(store),
        url: store && (store.primaryUrl ?? `https://${store.shopDomain}`),
        currency,
      },
      ordersReadAt: store?.postSalesSyncedAt?.toISOString() ?? null,
      ordersUnreadSince: store?.postSalesBackfillFrom?.toISOString() ?? null,
      collabs: loaded.records.map((record) =>
        toCollab(record, loaded, {
          timeZone,
          currency,
          showContact: canDraft,
          otherClients: isAdmin
            ? elsewhere.filter((row) => row.creatorId === record.creator.id).length
            : null,
        })
      ),
    };
  },

  /** People the agency knows. Name and profiles only: not whom they work for, nor how to reach them. */
  async search(organizationId: string, q: string): Promise<CreatorSearchHit[]> {
    const contains = q.replace(/^@/, '');
    return prisma.socialCreator.findMany({
      where: {
        organizationId,
        OR: [
          { name: { contains } },
          { instagram: { contains } },
          { youtube: { contains } },
          { otherHandle: { contains } },
        ],
      },
      select: { id: true, name: true, instagram: true, youtube: true, otherHandle: true },
      orderBy: { name: 'asc' },
      take: SEARCH_LIMIT,
    });
  },

  async create(gc: GrowthClient, body: CreateCollabBody, userId: string): Promise<{ id: string }> {
    const { organizationId } = gc;
    const creatorId = body.creatorId ?? randomUUID();
    if (body.creatorId) {
      const known = await prisma.socialCreator.count({ where: { id: creatorId, organizationId } });
      if (!known) throw new HttpError(404, 'This creator was not found.');
    }
    const id = randomUUID();
    await prisma.$transaction([
      ...(body.creator
        ? [
            prisma.socialCreator.create({
              data: { ...body.creator, id: creatorId, organizationId, createdById: userId },
            }),
          ]
        : []),
      prisma.socialCreatorCollab.create({
        data: { ...body.collab, id, ...ownOf(gc), creatorId, createdById: userId },
      }),
    ]);
    return { id };
  },

  /** The person, for every client of the agency. Only somebody this client works with. */
  async updateCreator(gc: GrowthClient, id: string, body: UpdateCreatorBody): Promise<void> {
    const here = await prisma.socialCreatorCollab.count({
      where: { creatorId: id, ...ownOf(gc) },
    });
    if (!here) throw new HttpError(404, NOT_FOUND);
    await prisma.socialCreator.updateMany({
      where: { id, organizationId: gc.organizationId },
      data: body,
    });
  },

  async updateCollab(gc: GrowthClient, id: string, body: UpdateCollabBody): Promise<void> {
    const collab = await findCollab(gc, id);
    const isMoved = body.stage !== undefined && body.stage !== collab.stage;
    await prisma.socialCreatorCollab.updateMany({
      where: { id, ...ownOf(gc) },
      data: { ...body, ...(isMoved ? { stageChangedAt: new Date() } : {}) },
    });
  },

  async addDeliverable(
    gc: GrowthClient,
    collabId: string,
    { kind, dueDate }: CreateDeliverableBody
  ): Promise<{ id: string }> {
    await findCollab(gc, collabId);
    const { id } = await prisma.socialCreatorDeliverable.create({
      data: { ...ownOf(gc), collabId, kind, dueDate: dueDate ? dayToDate(dueDate) : null },
    });
    return { id };
  },

  async updateDeliverable(
    gc: GrowthClient,
    id: string,
    { reuse, dueDate, postedAt, ...body }: UpdateDeliverableBody,
    userId: string
  ): Promise<void> {
    const row = await findDeliverable(gc, id);
    const data: Prisma.SocialCreatorDeliverableUpdateManyMutationInput = { ...body };
    if (dueDate !== undefined) data.dueDate = dueDate ? dayToDate(dueDate) : null;
    if (postedAt !== undefined) data.postedAt = postedAt ? dayToDate(postedAt) : null;

    const isNewFile = body.mediaId !== undefined && body.mediaId !== row.mediaId;
    if (body.mediaId && isNewFile) {
      const media = await mediaRepository.findById(gc.scope, body.mediaId);
      if (!media) throw new HttpError(404, 'This file is not in the media library of this client.');
      // The file is here, so it is no longer due.
      if (row.status === 'due' && !body.status) data.status = 'received';
    }
    if (data.status !== undefined && data.status !== row.status) {
      data.statusChangedAt = new Date();
      if (data.status === 'posted' && !postedAt && !row.postedAt) {
        data.postedAt = dayToDate(todayIn((await creatorStore(gc)).timeZone));
      }
      if (data.status !== 'posted') data.postedAt = null;
    }
    // Nobody has looked at the label of another post yet.
    if (body.postUrl !== undefined && body.postUrl !== row.postUrl && !body.disclosure) {
      data.disclosure = 'not_checked';
    }

    const isOtherFile = isNewFile && row.mediaId !== null;
    if (reuse?.allowed) {
      const isSame =
        !isOtherFile &&
        row.reuseAllowed &&
        row.reuseScope === reuse.scope &&
        row.reuseProof === reuse.proof &&
        dayOf(row.reuseUntil) === reuse.until;
      if (!isSame) {
        Object.assign(data, {
          reuseAllowed: true,
          reuseScope: reuse.scope,
          reuseProof: reuse.proof,
          reuseUntil: reuse.until ? dayToDate(reuse.until) : null,
          reuseById: userId,
          reuseAt: new Date(),
        });
      }
    } else if (reuse || isOtherFile) {
      // Taken back, or given for a file that is no longer here.
      Object.assign(data, {
        ...{ reuseAllowed: false, reuseScope: null, reuseProof: null },
        ...{ reuseUntil: null, reuseById: null, reuseAt: null },
      });
    }
    await prisma.socialCreatorDeliverable.updateMany({ where: { id, ...ownOf(gc) }, data });
  },

  async removeDeliverable(gc: GrowthClient, id: string): Promise<void> {
    await findDeliverable(gc, id);
    await prisma.socialCreatorDeliverable.deleteMany({ where: { id, ...ownOf(gc) } });
  },

  /** Orders with this code count for the creator; those since its first day are read again. */
  async addCode(
    gc: GrowthClient,
    collabId: string,
    { code, startsOn }: CreateCreatorCodeBody
  ): Promise<{ id: string; code: string }> {
    await findCollab(gc, collabId);
    const { timeZone } = await creatorStore(gc);
    const first = startsOn ?? todayIn(timeZone);
    const startsAt = zonedDayRange(first, first, timeZone).gte;
    const readFrom = creatorReadFrom(startsAt);
    try {
      const [row] = await prisma.$transaction([
        prisma.socialCreatorCode.create({ data: { ...ownOf(gc), collabId, code, startsAt } }),
        ...(readFrom
          ? [postSalesRepository.readAgain({ customerId: gc.customerId }, readFrom)]
          : []),
      ]);
      return { id: row.id, code: row.code };
    } catch (error) {
      if (!isTaken(error)) throw error;
      throw new HttpError(
        409,
        'This code already belongs to a creator of this client. Give every creator a code of their own.'
      );
    }
  },

  /** The code stops counting now; what else is known about its orders comes with the next read. */
  async removeCode(gc: GrowthClient, id: string): Promise<void> {
    const own = ownOf(gc);
    const row = await prisma.socialCreatorCode.findFirst({ where: { id, ...own } });
    if (!row) throw new HttpError(404, 'This code was not found.');
    const readFrom = creatorReadFrom(row.startsAt);
    await prisma.$transaction([
      prisma.socialCreatorCode.deleteMany({ where: { id, ...own } }),
      releaseCreatorSales(prisma, { ...own, creatorCodeId: id }),
      ...(readFrom ? [postSalesRepository.readAgain({ customerId: gc.customerId }, readFrom)] : []),
    ]);
  },

  /**
   * The creator's one tracked link to the store. Asked again with another page, the same link leads
   * there: it may already be in a bio.
   */
  async setLink(
    gc: GrowthClient,
    collabId: string,
    targetUrl: string | undefined
  ): Promise<{ shortUrl: string }> {
    const own = ownOf(gc);
    const collab = await findCollab(gc, collabId);
    const { store } = await creatorStore(gc);
    if (!store) throw new HttpError(400, 'Connect the Shopify store first.');
    const target = targetUrl ?? store.primaryUrl ?? `https://${store.shopDomain}`;
    if (!isStoreUrl(target, store)) {
      throw new HttpError(
        400,
        `The page must be on this client's store: ${store.primaryUrl ?? store.shopDomain}`
      );
    }

    const made = collab.shortLinkId
      ? await prisma.socialShortLink.findFirst({
          where: { id: collab.shortLinkId, ...own, deletedAt: null },
        })
      : null;
    if (made) {
      await prisma.socialShortLink.updateMany({
        where: { id: made.id, ...own },
        data: { targetUrl: target },
      });
      return { shortUrl: shortUrlFor(made.code) };
    }
    const creator = await prisma.socialCreator.findFirst({
      where: { id: collab.creatorId, organizationId: gc.organizationId },
    });
    const link = await insertShortLink(gc.organizationId, gc.customerId, {
      targetUrl: target,
      utmSource: LINK_SOURCE,
      utmMedium: LINK_MEDIUM,
      // A name in another script leaves nothing for an address.
      utmCampaign: campaignSlug(creator?.name) || campaignSlug(creator?.instagram) || LINK_SOURCE,
      utmTerm: null,
      utmContent: null,
      kind: 'creator',
    });
    await prisma.socialCreatorCollab.updateMany({
      where: { id: collabId, ...own },
      data: { shortLinkId: link.id },
    });
    return { shortUrl: shortUrlFor(link.code) };
  },
};
