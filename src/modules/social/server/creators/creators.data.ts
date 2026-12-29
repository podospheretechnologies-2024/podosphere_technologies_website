import 'server-only';
import type {
  SocialCreator,
  SocialCreatorCode,
  SocialCreatorCollab,
  SocialCreatorDeliverable,
} from '@/generated/prisma/client';
import { todayIn } from '@/shared/lib/metric-window';
import { prisma } from '@/shared/lib/prisma';
import type {
  CreatorDeal,
  CreatorMatch,
  CreatorStage,
  DeliverableKind,
  DeliverableStatus,
  Disclosure,
} from '../../config/creators';
import { estimateCost } from '../../lib/creator-estimate';
import { waitingOf } from '../../lib/creator-waiting';
import { moneyParts } from '../../lib/money-parts';
import type { CreatorCollab, CreatorDeliverable, CreatorSales } from '../../types/creators';
import type { SalesSum } from '../../types/post-sales';
import { localDay } from '../growth/growth-metrics';
import { shortUrlFor } from '../short-links/short-link.service';

/** Reads collaborations with everything that hangs on them. Only `where` decides whose they are. */

const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
const DEFAULT_CURRENCY = 'INR';

/** One client, or the whole organisation for an owner or admin. */
export interface CreatorsOf {
  organizationId: string;
  customerId?: string;
}

/** What the person who asks may do and see. */
export interface CreatorViewer {
  canDraft: boolean;
  canReview: boolean;
  isAdmin: boolean;
  canSeeClient: (customerId: string) => boolean;
}

/**
 * Phone, email and notes are the same for every client a creator works with, so they are only for
 * people who may see all of those clients.
 */
export const seesEveryClient = (viewer: CreatorViewer, customerIds: readonly string[]) =>
  viewer.isAdmin || customerIds.every((id) => viewer.canSeeClient(id));

/** Every client of the agency this creator works with. */
export async function clientsOfCreator(organizationId: string, creatorId: string) {
  const rows = await prisma.socialCreatorCollab.groupBy({
    by: ['customerId'],
    where: { organizationId, creatorId },
  });
  return rows.map((row) => row.customerId);
}

export const dayOf = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const numberOf = (value: { toNumber(): number } | null) => value?.toNumber() ?? null;

/** The store the numbers and days of this client go by. */
export async function creatorStore({ organizationId, customerId }: Required<CreatorsOf>) {
  const store = await prisma.socialShopifyStore.findFirst({
    where: { organizationId, customerId },
  });
  return {
    store,
    currency: store?.currency ?? DEFAULT_CURRENCY,
    timeZone: store?.timeZone ?? DEFAULT_TIME_ZONE,
  };
}

/** The permission is written down and still counts on that day. */
export function mayReuse(
  row: Pick<SocialCreatorDeliverable, 'mediaId' | 'reuseAllowed' | 'reuseUntil'>,
  today: string
): boolean {
  return Boolean(row.mediaId) && row.reuseAllowed && (dayOf(row.reuseUntil) ?? today) >= today;
}

interface SaleRow {
  creatorCollabId: string | null;
  creatorMatch: string | null;
  orders: number;
  currency: string;
  amount: number;
}

function salesOf(rows: SaleRow[]): CreatorSales {
  const sum = (...matches: CreatorMatch[]): SalesSum => {
    const own = rows.filter((row) => matches.includes(row.creatorMatch as CreatorMatch));
    return {
      orders: own.reduce((total, row) => total + row.orders, 0),
      sales: moneyParts(own),
    };
  };
  return {
    sure: sum('code'),
    likely: sum('last_click'),
    total: sum('code', 'last_click'),
    earlier: sum('first_click'),
  };
}

export interface CollabRecord {
  collab: SocialCreatorCollab;
  creator: SocialCreator;
  deliverables: SocialCreatorDeliverable[];
  codes: SocialCreatorCode[];
  link: { code: string; targetUrl: string; clicks: number } | null;
  sales: CreatorSales;
}

export interface CreatorRecords {
  records: CollabRecord[];
  files: Map<string, { name: string; url: string }>;
  users: Map<string, string>;
}

export async function loadCollabs(
  of: CreatorsOf,
  only: { id?: string; creatorId?: string } = {}
): Promise<CreatorRecords> {
  const { organizationId, customerId } = of;
  const own = { organizationId, ...(customerId ? { customerId } : {}) };
  const collabs = await prisma.socialCreatorCollab.findMany({
    where: { ...own, ...only },
    orderBy: { stageChangedAt: 'desc' },
  });
  if (collabs.length === 0) return { records: [], files: new Map(), users: new Map() };
  const collabIds = collabs.map((row) => row.id);
  const [creators, deliverables, codes, links, sales] = await Promise.all([
    prisma.socialCreator.findMany({
      where: { organizationId, id: { in: [...new Set(collabs.map((row) => row.creatorId))] } },
    }),
    prisma.socialCreatorDeliverable.findMany({
      where: { ...own, collabId: { in: collabIds } },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.socialCreatorCode.findMany({
      where: { ...own, collabId: { in: collabIds } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.socialShortLink.findMany({
      where: {
        ...own,
        id: { in: collabs.flatMap((row) => row.shortLinkId ?? []) },
        deletedAt: null,
      },
    }),
    prisma.socialPostSale.groupBy({
      by: ['creatorCollabId', 'creatorMatch', 'currency'],
      where: { ...own, creatorCollabId: { in: collabIds }, cancelled: false },
      _count: { _all: true },
      _sum: { total: true },
    }),
  ]);
  const mediaIds = deliverables.flatMap((row) => row.mediaId ?? []);
  const userIds = [...new Set(deliverables.flatMap((row) => row.reuseById ?? []))];
  const [media, users] = await Promise.all([
    mediaIds.length
      ? prisma.socialMedia.findMany({ where: { ...own, id: { in: mediaIds }, deletedAt: null } })
      : [],
    userIds.length
      ? prisma.user.findMany({
          where: { organizationId, id: { in: userIds } },
          select: { id: true, name: true, email: true },
        })
      : [],
  ]);

  const saleRows = sales.map((row) => ({
    creatorCollabId: row.creatorCollabId,
    creatorMatch: row.creatorMatch,
    orders: row._count._all,
    currency: row.currency,
    amount: row._sum.total?.toNumber() ?? 0,
  }));
  const creatorById = new Map(creators.map((row) => [row.id, row]));
  const linkById = new Map(links.map((row) => [row.id, row]));
  return {
    records: collabs.flatMap((collab) => {
      const creator = creatorById.get(collab.creatorId);
      if (!creator) return [];
      const link = linkById.get(collab.shortLinkId ?? '');
      return {
        collab,
        creator,
        deliverables: deliverables.filter((row) => row.collabId === collab.id),
        codes: codes.filter((row) => row.collabId === collab.id),
        link: link ? { code: link.code, targetUrl: link.targetUrl, clicks: link.clicks } : null,
        sales: salesOf(saleRows.filter((row) => row.creatorCollabId === collab.id)),
      };
    }),
    files: new Map(
      media.map((row) => [row.id, { name: row.originalName ?? row.name, url: row.path }])
    ),
    users: new Map(users.map((user) => [user.id, user.name || user.email])),
  };
}

function toDeliverable(
  row: SocialCreatorDeliverable,
  { files, users }: Pick<CreatorRecords, 'files' | 'users'>,
  today: string
): CreatorDeliverable {
  const file = files.get(row.mediaId ?? '');
  return {
    id: row.id,
    updatedAt: row.updatedAt.toISOString(),
    kind: row.kind as DeliverableKind,
    dueDate: dayOf(row.dueDate),
    status: row.status as DeliverableStatus,
    postUrl: row.postUrl,
    postedAt: dayOf(row.postedAt),
    disclosure: row.disclosure as Disclosure,
    file: row.mediaId
      ? { id: row.mediaId, name: file?.name ?? '', url: file?.url ?? null, gone: !file }
      : null,
    reuse: {
      allowed: row.reuseAllowed,
      scope: row.reuseScope,
      proof: row.reuseProof,
      until: dayOf(row.reuseUntil),
      recordedBy: users.get(row.reuseById ?? '') ?? null,
      recordedAt: row.reuseAt?.toISOString() ?? null,
    },
    canDraft: Boolean(file) && mayReuse(row, today),
  };
}

export function toCollab(
  { collab, creator, deliverables, codes, link, sales }: CollabRecord,
  records: Pick<CreatorRecords, 'files' | 'users'>,
  view: {
    timeZone: string;
    currency: string;
    viewer: CreatorViewer;
    /** The other clients this creator works with. */
    elsewhere: readonly string[];
  }
): CreatorCollab {
  const { timeZone, currency, viewer, elsewhere } = view;
  const today = todayIn(timeZone);
  // Money and terms are for the people who work with them, not for everybody who may look.
  const showTerms = viewer.canDraft || viewer.canReview;
  const deal = {
    feeAmount: showTerms ? numberOf(collab.feeAmount) : null,
    commissionPercent: showTerms ? numberOf(collab.commissionPercent) : null,
    productValue: showTerms ? numberOf(collab.productValue) : null,
  };
  return {
    id: collab.id,
    updatedAt: collab.updatedAt.toISOString(),
    title: collab.title,
    stage: collab.stage as CreatorStage,
    stageChangedAt: collab.stageChangedAt.toISOString(),
    dealType: collab.dealType as CreatorDeal,
    ...deal,
    agreedNote: showTerms ? collab.agreedNote : null,
    creator: {
      id: creator.id,
      updatedAt: creator.updatedAt.toISOString(),
      name: creator.name,
      instagram: creator.instagram,
      youtube: creator.youtube,
      otherHandle: creator.otherHandle,
      city: creator.city,
      contact:
        viewer.canDraft && seesEveryClient(viewer, elsewhere)
          ? { phone: creator.phone, email: creator.email, notes: creator.notes }
          : null,
      worksElsewhere: elsewhere.length > 0,
      otherClients: viewer.isAdmin ? elsewhere.length : null,
    },
    deliverables: deliverables.map((row) => toDeliverable(row, records, today)),
    codes: codes.map(({ id, code, startsAt }) => ({
      id,
      code,
      startsOn: localDay(startsAt, timeZone),
    })),
    link: link && {
      shortUrl: shortUrlFor(link.code),
      targetUrl: link.targetUrl,
      clicks: link.clicks,
    },
    sales,
    estimate: showTerms ? estimateCost(deal, sales.total.sales, currency) : null,
    waiting: waitingOf(
      {
        stage: collab.stage as CreatorStage,
        stageSince: localDay(collab.stageChangedAt, timeZone),
        deliverables: deliverables.map((row) => ({
          status: row.status as DeliverableStatus,
          statusSince: localDay(row.statusChangedAt, timeZone),
          dueDate: dayOf(row.dueDate),
          disclosure: row.disclosure as Disclosure,
        })),
      },
      today
    ),
  };
}
