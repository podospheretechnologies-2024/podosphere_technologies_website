import 'server-only';
import {
  Prisma,
  type SocialBioItem,
  type SocialBioLink,
  type SocialBioPage,
} from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { scopeWhere, type ClientScope } from '@/shared/server/client-scope';
import type { BioBlock } from '../../config/bio';
import type { BioItemFacts, BioLook } from '../../types/bio';

export type BioPageRow = SocialBioPage & { links: SocialBioLink[]; items: SocialBioItem[] };

const pageInclude = {
  links: { orderBy: { position: 'asc' } },
  items: { orderBy: { position: 'asc' } },
} satisfies Prisma.SocialBioPageInclude;

interface PageScalars {
  slug: string;
  title: string;
  headline: string | null;
  avatarUrl: string | null;
  theme: string;
  published: boolean;
  /** These three stay as they are when they are undefined. */
  look?: BioLook | null;
  layout?: BioBlock[];
  noindex?: boolean;
}

interface LinkInput {
  id?: string;
  label: string;
  url: string;
}

/** One item as the server read it, in the order of the page. */
export interface ItemInput extends BioItemFacts {
  id?: string;
  kind: SocialBioItem['kind'];
  productId: string | null;
  variantId: string | null;
  postGroup: string | null;
  postImageUrl: string | null;
  coverUrl: string | null;
  targetUrl: string;
}

function pageData({ look, layout, ...page }: PageScalars) {
  return {
    ...page,
    ...(look === undefined
      ? {}
      : { look: (look as unknown as Prisma.InputJsonValue | null) ?? Prisma.DbNull }),
    ...(layout === undefined ? {} : { layout }),
  };
}

/** With `id: undefined` Prisma keeps the id of a row, or makes one. */
const itemData = (item: ItemInput, position: number) => ({ ...item, id: undefined, position });

/** Changes, adds and removes items of one page; an item that stays keeps its clicks. */
async function saveItems(
  tx: Prisma.TransactionClient,
  page: SocialBioPage,
  items: readonly ItemInput[]
): Promise<void> {
  const existing = await tx.socialBioItem.findMany({
    where: { bioPageId: page.id },
    select: { id: true },
  });
  const ids = new Set(existing.map((item) => item.id));
  const kept = new Set(items.flatMap(({ id }) => (id && ids.has(id) ? [id] : [])));
  await tx.socialBioItem.deleteMany({
    where: { bioPageId: page.id, id: { notIn: [...kept] } },
  });
  for (const [position, item] of items.entries()) {
    // An id of another page, or the same id twice, makes a new item.
    if (item.id && kept.delete(item.id)) {
      await tx.socialBioItem.update({ where: { id: item.id }, data: itemData(item, position) });
    } else {
      const { organizationId, customerId } = page;
      await tx.socialBioItem.create({
        data: { ...itemData(item, position), bioPageId: page.id, organizationId, customerId },
      });
    }
  }
}

export const bioPageRepository = {
  list(scope: ClientScope): Promise<BioPageRow[]> {
    return prisma.socialBioPage.findMany({
      where: { ...scopeWhere(scope), deletedAt: null },
      orderBy: { createdAt: 'desc' },
      include: pageInclude,
    });
  },

  findById(scope: ClientScope, id: string): Promise<BioPageRow | null> {
    return prisma.socialBioPage.findFirst({
      where: { id, ...scopeWhere(scope), deletedAt: null },
      include: pageInclude,
    });
  },

  /** Public lookup for /b/[slug]: only a published, non-deleted page. */
  findPublishedBySlug(slug: string): Promise<BioPageRow | null> {
    return prisma.socialBioPage.findFirst({
      where: { slug, published: true, deletedAt: null },
      include: pageInclude,
    });
  },

  slugTaken(slug: string, exceptId?: string): Promise<SocialBioPage | null> {
    return prisma.socialBioPage.findFirst({
      where: { slug, deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
  },

  create(
    organizationId: string,
    customerId: string | null,
    page: PageScalars,
    links: LinkInput[],
    items: ItemInput[] = []
  ): Promise<BioPageRow> {
    return prisma.socialBioPage.create({
      data: {
        organizationId,
        customerId,
        ...pageData(page),
        items: {
          create: items.map((item, position) => ({
            ...itemData(item, position),
            organizationId,
            customerId,
          })),
        },
        links: {
          create: links.map((link, index) => ({
            label: link.label,
            url: link.url,
            position: index,
          })),
        },
      },
      include: pageInclude,
    });
  },

  /**
   * Updates the page and reconciles its links and items, keeping the click count of those that stay.
   * Without `items` they are left alone.
   */
  async save(
    id: string,
    page: PageScalars,
    links: LinkInput[],
    items?: ItemInput[]
  ): Promise<BioPageRow> {
    return prisma.$transaction(async (tx) => {
      const saved = await tx.socialBioPage.update({ where: { id }, data: pageData(page) });
      if (items) await saveItems(tx, saved, items);

      const existing = await tx.socialBioLink.findMany({
        where: { bioPageId: id },
        select: { id: true },
      });
      const existingIds = new Set(existing.map((link) => link.id));
      const keptIds = new Set(
        links.filter((link) => link.id && existingIds.has(link.id)).map((link) => link.id)
      );

      const toDelete = existing.filter((link) => !keptIds.has(link.id)).map((link) => link.id);
      if (toDelete.length > 0) {
        await tx.socialBioLink.deleteMany({ where: { id: { in: toDelete } } });
      }

      for (let index = 0; index < links.length; index += 1) {
        const link = links[index];
        if (link.id && existingIds.has(link.id)) {
          await tx.socialBioLink.update({
            where: { id: link.id },
            data: { label: link.label, url: link.url, position: index },
          });
        } else {
          await tx.socialBioLink.create({
            data: { bioPageId: id, label: link.label, url: link.url, position: index },
          });
        }
      }

      return tx.socialBioPage.findUniqueOrThrow({ where: { id }, include: pageInclude });
    });
  },

  softDelete(id: string): Promise<SocialBioPage> {
    return prisma.socialBioPage.update({ where: { id }, data: { deletedAt: new Date() } });
  },

  incrementViews(id: string): Promise<SocialBioPage> {
    return prisma.socialBioPage.update({ where: { id }, data: { views: { increment: 1 } } });
  },

  /** Resolve a link for the public /bl/[id] redirect; only links on a published page. */
  findRedirectTarget(
    linkId: string
  ): Promise<(SocialBioLink & { bioPage: Pick<SocialBioPage, 'published' | 'deletedAt'> }) | null> {
    return prisma.socialBioLink.findFirst({
      where: { id: linkId, bioPage: { published: true, deletedAt: null } },
      include: { bioPage: { select: { published: true, deletedAt: true } } },
    });
  },

  /** Resolve an item for the public /bi/[id] redirect; only items on a published page. */
  findItemTarget(itemId: string): Promise<Pick<SocialBioItem, 'id' | 'targetUrl'> | null> {
    return prisma.socialBioItem.findFirst({
      where: { id: itemId, bioPage: { published: true, deletedAt: null } },
      select: { id: true, targetUrl: true },
    });
  },

  incrementItemClicks(itemId: string): Promise<SocialBioItem> {
    return prisma.socialBioItem.update({
      where: { id: itemId },
      data: { clicks: { increment: 1 } },
    });
  },

  /** Items of one page that show a product, the longest unchecked first. */
  listProductItems(bioPageId: string): Promise<SocialBioItem[]> {
    return prisma.socialBioItem.findMany({
      where: { bioPageId, productId: { not: null } },
      orderBy: [{ priceCheckedAt: 'asc' }, { position: 'asc' }],
    });
  },

  /** What the shop says now. Nothing happens when an editor changed or removed the item meanwhile. */
  updateFacts(
    item: Pick<SocialBioItem, 'id' | 'productId' | 'variantId'>,
    facts: Partial<BioItemFacts> & { targetUrl?: string }
  ): Promise<Prisma.BatchPayload> {
    const { id, productId, variantId } = item;
    return prisma.socialBioItem.updateMany({ where: { id, productId, variantId }, data: facts });
  },

  incrementClicks(linkId: string): Promise<SocialBioLink> {
    return prisma.socialBioLink.update({
      where: { id: linkId },
      data: { clicks: { increment: 1 } },
    });
  },
};
