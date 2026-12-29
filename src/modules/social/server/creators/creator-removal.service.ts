import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import { channelOptionMediaIds, readChannelOptions } from '../../config/channel-options';
import { CONTACT_ELSEWHERE } from '../../config/creators';
import type { GrowthClient } from '../growth/growth-scope';
import { mediaService } from '../media/media.service';
import { postSalesRepository } from '../post-sales/post-sales.repository';
import { shortUrlFor } from '../short-links/short-link.service';
import { creatorReadFrom, releaseCreatorSales } from './creator-sales.repository';
import {
  clientsOfCreator,
  dayOf,
  loadCollabs,
  seesEveryClient,
  type CreatorsOf,
  type CreatorViewer,
} from './creators.data';
import type { RemoveCreatorBody } from './creators.schema';

const NOT_FOUND = 'This creator was not found for this client.';

/**
 * Deletes these collaborations with their deliverables and codes. Their orders stay the store's
 * without a creator, their links stop working, and people who are left without any collaboration go
 * as well. Returns the files that were attached.
 */
async function removeCollabs(
  tx: Prisma.TransactionClient,
  { organizationId, customerId }: CreatorsOf,
  only: { id?: string; creatorId?: string } = {}
): Promise<{ removed: number; mediaIds: string[] }> {
  const own = { organizationId, ...(customerId ? { customerId } : {}) };
  const collabs = await tx.socialCreatorCollab.findMany({
    where: { ...own, ...only },
    select: { id: true, customerId: true, creatorId: true, shortLinkId: true, createdAt: true },
  });
  if (collabs.length === 0) return { removed: 0, mediaIds: [] };
  const ids = collabs.map((row) => row.id);
  const ofCollabs = { ...own, collabId: { in: ids } };
  const [files, codes] = await Promise.all([
    tx.socialCreatorDeliverable.findMany({
      where: { ...ofCollabs, mediaId: { not: null } },
      select: { mediaId: true },
    }),
    tx.socialCreatorCode.findMany({
      where: ofCollabs,
      select: { customerId: true, startsAt: true },
    }),
  ]);

  await releaseCreatorSales(tx, { ...own, creatorCollabId: { in: ids } });
  await tx.socialShortLink.updateMany({
    where: {
      ...own,
      kind: 'creator',
      id: { in: collabs.flatMap((row) => row.shortLinkId ?? []) },
    },
    // The campaign is the creator's name.
    data: { deletedAt: new Date(), trackKey: null, utmCampaign: null },
  });
  // As after removing a code: the link of another creator may have led to the same orders.
  const starts = [
    ...codes,
    ...collabs
      .filter((row) => row.shortLinkId)
      .map((row) => ({ customerId: row.customerId, startsAt: row.createdAt })),
  ];
  for (const row of starts) {
    const readFrom = creatorReadFrom(row.startsAt);
    if (readFrom) await postSalesRepository.readAgain({ customerId: row.customerId }, readFrom, tx);
  }
  await tx.socialCreatorCode.deleteMany({ where: ofCollabs });
  await tx.socialCreatorDeliverable.deleteMany({ where: ofCollabs });
  await tx.socialCreatorCollab.deleteMany({ where: { ...own, id: { in: ids } } });

  const creatorIds = [...new Set(collabs.map((row) => row.creatorId))];
  const left = await tx.socialCreatorCollab.findMany({
    where: { organizationId, creatorId: { in: creatorIds } },
    select: { creatorId: true },
  });
  const busy = new Set(left.map((row) => row.creatorId));
  await tx.socialCreator.deleteMany({
    where: { organizationId, id: { in: creatorIds.filter((id) => !busy.has(id)) } },
  });
  return { removed: collabs.length, mediaIds: files.flatMap((row) => row.mediaId ?? []) };
}

/** Those of the files that something not finished still needs: publishing fails on a deleted file. */
async function filesInUse(organizationId: string, mediaIds: string[]): Promise<Set<string>> {
  const [deliverables, posts] = await Promise.all([
    prisma.socialCreatorDeliverable.findMany({
      where: { organizationId, mediaId: { in: mediaIds } },
      select: { mediaId: true },
    }),
    // Drafts, planned posts and failed ones that can be tried again.
    prisma.socialPost.findMany({
      where: { organizationId, deletedAt: null, state: { not: 'PUBLISHED' } },
      select: { media: true, settings: true },
    }),
  ]);
  const used = new Set([
    ...deliverables.map((row) => row.mediaId),
    ...posts.flatMap(({ media, settings }) => [
      ...(Array.isArray(media) ? media.map((item) => (item as { id?: string } | null)?.id) : []),
      ...channelOptionMediaIds(readChannelOptions(settings)),
    ]),
  ]);
  return new Set(mediaIds.filter((id) => used.has(id)));
}

/** Out of the library, but for files that are still needed. Returns the names of those. */
async function removeFiles(scope: ClientScope, all: string[]): Promise<string[]> {
  const mediaIds = [...new Set(all)];
  if (mediaIds.length === 0) return [];
  const { organizationId } = scope;
  const used = await filesInUse(organizationId, mediaIds);
  for (const id of mediaIds) {
    if (used.has(id)) continue;
    try {
      await mediaService.remove(scope, id);
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      // Put into a post a moment ago: it stays, like the others.
      if (error.status === 409) used.add(id);
      // 404: somebody deleted it before.
      else if (error.status !== 404) throw error;
    }
  }
  if (used.size === 0) return [];
  const kept = await prisma.socialMedia.findMany({
    where: { organizationId, id: { in: [...used] }, deletedAt: null },
    select: { name: true, originalName: true },
  });
  return kept.map((row) => row.originalName ?? row.name);
}

export interface RemovedCreator {
  /** Names of files that stay in the library because something still uses them. */
  keptFiles: string[];
}

export const creatorRemovalService = {
  /** One collaboration. The person goes with their last one. */
  async removeCollab(
    gc: GrowthClient,
    id: string,
    { files }: { files: boolean }
  ): Promise<RemovedCreator> {
    const { organizationId, customerId } = gc;
    const { removed, mediaIds } = await prisma.$transaction((tx) =>
      removeCollabs(tx, { organizationId, customerId }, { id })
    );
    if (!removed) throw new HttpError(404, NOT_FOUND);
    const keptFiles = files ? await removeFiles(gc.scope, mediaIds) : [];
    await logAudit({ action: 'creator.collab.remove', targetType: 'creator_collab', targetId: id });
    return { keptFiles };
  },

  /**
   * The creator with everything of this client. `everywhere` also takes the other clients of the
   * agency and is only for somebody who sees them all.
   */
  async removeCreator(
    gc: GrowthClient,
    creatorId: string,
    { everywhere, files }: RemoveCreatorBody,
    isAdmin: boolean
  ): Promise<RemovedCreator> {
    const { organizationId, customerId } = gc;
    if (everywhere && !isAdmin) {
      throw new HttpError(403, 'Only an owner or admin can remove a creator from every client.');
    }
    const here = await prisma.socialCreatorCollab.count({
      where: { creatorId, organizationId, customerId },
    });
    if (!here) throw new HttpError(404, NOT_FOUND);
    const { removed, mediaIds } = await prisma.$transaction((tx) =>
      removeCollabs(tx, { organizationId, ...(everywhere ? {} : { customerId }) }, { creatorId })
    );
    const scope = everywhere ? { organizationId, customerIds: 'all' as const } : gc.scope;
    const keptFiles = files ? await removeFiles(scope, mediaIds) : [];
    await logAudit({
      action: 'creator.remove',
      targetType: 'creator',
      targetId: creatorId,
      metadata: { collabs: removed, everywhere, files },
    });
    return { keptFiles };
  },

  /** Part of deleting a client: what was agreed with creators for it goes. Files stay in the library. */
  async forgetClient(
    tx: Prisma.TransactionClient,
    organizationId: string,
    customerId: string
  ): Promise<void> {
    await removeCollabs(tx, { organizationId, customerId });
  },

  /**
   * Everything held about the creator, to hand over when they ask for it. An owner or admin gets the
   * work for all clients, anybody else that for this client. Contact details as on the tab.
   */
  async exportCreator(gc: GrowthClient, creatorId: string, viewer: CreatorViewer) {
    const { organizationId, customerId } = gc;
    const { isAdmin } = viewer;
    const { records, files, users } = await loadCollabs(
      { organizationId, ...(isAdmin ? {} : { customerId }) },
      { creatorId }
    );
    if (!records.some(({ collab }) => collab.customerId === customerId)) {
      throw new HttpError(404, NOT_FOUND);
    }
    const clients = await prisma.socialCustomer.findMany({
      where: { organizationId, id: { in: records.map(({ collab }) => collab.customerId) } },
      select: { id: true, name: true },
    });
    const clientName = new Map(clients.map((client) => [client.id, client.name]));
    const { creator } = records[0]!;
    const showContact = seesEveryClient(viewer, await clientsOfCreator(organizationId, creatorId));
    await logAudit({ action: 'creator.export', targetType: 'creator', targetId: creatorId });
    return {
      exportedAt: new Date().toISOString(),
      scope: isAdmin ? 'All clients of the agency' : `Only the client ${gc.customerName}`,
      creator: {
        name: creator.name,
        instagram: creator.instagram,
        youtube: creator.youtube,
        otherHandle: creator.otherHandle,
        city: creator.city,
        ...(showContact
          ? { phone: creator.phone, email: creator.email, notes: creator.notes }
          : { contact: CONTACT_ELSEWHERE }),
        createdAt: creator.createdAt,
        updatedAt: creator.updatedAt,
      },
      collaborations: records.map(({ collab, deliverables, codes, link, sales }) => ({
        client: clientName.get(collab.customerId) ?? null,
        title: collab.title,
        stage: collab.stage,
        stageChangedAt: collab.stageChangedAt,
        dealType: collab.dealType,
        feeAmount: collab.feeAmount?.toNumber() ?? null,
        commissionPercent: collab.commissionPercent?.toNumber() ?? null,
        productValue: collab.productValue?.toNumber() ?? null,
        agreedNote: collab.agreedNote,
        createdAt: collab.createdAt,
        updatedAt: collab.updatedAt,
        deliverables: deliverables.map((row) => ({
          kind: row.kind,
          status: row.status,
          statusChangedAt: row.statusChangedAt,
          dueDate: dayOf(row.dueDate),
          postUrl: row.postUrl,
          postedAt: dayOf(row.postedAt),
          disclosure: row.disclosure,
          file: files.get(row.mediaId ?? '') ?? null,
          reuse: {
            allowed: row.reuseAllowed,
            scope: row.reuseScope,
            proof: row.reuseProof,
            until: dayOf(row.reuseUntil),
            recordedBy: users.get(row.reuseById ?? '') ?? null,
            recordedAt: row.reuseAt,
          },
        })),
        codes: codes.map(({ code, startsAt, createdAt }) => ({ code, startsAt, createdAt })),
        link: link && {
          shortUrl: shortUrlFor(link.code),
          targetUrl: link.targetUrl,
          openings: link.clicks,
        },
        sales,
      })),
    };
  },
};
