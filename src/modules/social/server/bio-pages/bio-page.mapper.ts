import 'server-only';
import type { SocialBioItem } from '@/generated/prisma/client';
import { blockOrder } from '../../lib/bio-look';
import type { BioLook, BioPageItem, BioShopItem } from '../../types/bio';
import type { BioPageRow } from './bio-page.repository';
import { bioLookSchema } from './bio-page.schema';

/** The stored look, checked again; null when the page has none. */
export function readLook(value: unknown): BioLook | null {
  const look = value ? bioLookSchema.safeParse(value) : null;
  return look?.success ? look.data : null;
}

const amount = (value: SocialBioItem['price']) => (value === null ? null : Number(value));

export function toShopItem(item: SocialBioItem): BioShopItem {
  return {
    id: item.id,
    kind: item.kind === 'POST' ? 'post' : 'product',
    productId: item.productId,
    variantId: item.variantId,
    postGroup: item.postGroup,
    postImageUrl: item.postImageUrl,
    coverUrl: item.coverUrl,
    targetUrl: item.targetUrl,
    clicks: item.clicks,
    title: item.title,
    imageUrl: item.imageUrl,
    price: amount(item.price),
    priceFrom: item.priceFrom,
    compareAtPrice: amount(item.compareAtPrice),
    currency: item.currency,
    available: item.available,
    active: item.active,
    priceCheckedAt: item.priceCheckedAt?.toISOString() ?? null,
  };
}

/** For the people who edit the page. */
export function toPageItem(page: BioPageRow): BioPageItem {
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    headline: page.headline,
    avatarUrl: page.avatarUrl,
    theme: page.theme,
    published: page.published,
    views: page.views,
    links: page.links.map((link) => ({
      id: link.id,
      label: link.label,
      url: link.url,
      clicks: link.clicks,
    })),
    look: readLook(page.look),
    layout: blockOrder(page.layout),
    noindex: page.noindex,
    items: page.items.map(toShopItem),
    createdAt: page.createdAt.toISOString(),
  };
}
