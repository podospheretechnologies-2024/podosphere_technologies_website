import 'server-only';
import { BIO_PRICE_REFRESH_MS } from '../../config/bio';
import { blockOrder } from '../../lib/bio-look';
import { publicItems } from '../../lib/bio-items';
import type { PublicBioPage } from '../../types/bio';
import { buildDestinationUrl } from '../short-links/short-link.service';
import { readLook, toShopItem } from './bio-page.mapper';
import { bioPageRepository } from './bio-page.repository';
import { isHttpsUrl } from './bio-page.schema';

export interface PublicBioResult {
  id: string;
  page: PublicBioPage;
  /** A price was not read for a while: see `awaitPrices`. */
  pricesAreOld: boolean;
}

/** What anybody with the link gets. By slug, and only pages that are published. */
export const bioPublicService = {
  /** Page content for /b/[slug], or null when there is no published page. */
  async getPage(slug: string, now = Date.now()): Promise<PublicBioResult | null> {
    const page = await bioPageRepository.findPublishedBySlug(slug);
    if (!page) return null;
    return {
      id: page.id,
      page: {
        title: page.title,
        headline: page.headline,
        avatarUrl: page.avatarUrl,
        theme: page.theme,
        links: page.links.map((link) => ({ id: link.id, label: link.label })),
        look: readLook(page.look),
        layout: blockOrder(page.layout),
        noindex: page.noindex,
        sells: page.items.length > 0,
        items: publicItems(page.items.map(toShopItem), now),
      },
      pricesAreOld: page.items.some(
        ({ productId, priceCheckedAt }) =>
          productId !== null && now - (priceCheckedAt?.getTime() ?? 0) > BIO_PRICE_REFRESH_MS
      ),
    };
  },

  recordView(id: string): Promise<unknown> {
    return bioPageRepository.incrementViews(id);
  },

  /** Returns the destination URL for a bio link, or null when it is not clickable. */
  async resolveLink(linkId: string): Promise<string | null> {
    const link = await bioPageRepository.findRedirectTarget(linkId);
    return link ? link.url : null;
  },

  recordLinkClick(linkId: string): Promise<unknown> {
    return bioPageRepository.incrementClicks(linkId);
  },

  /** Where a product or post on the page goes, marked so the shop sees that the page sent them. */
  async resolveItem(itemId: string): Promise<string | null> {
    const item = await bioPageRepository.findItemTarget(itemId);
    if (!item || !isHttpsUrl(item.targetUrl)) return null;
    return buildDestinationUrl({
      targetUrl: item.targetUrl,
      utmSource: 'bio',
      utmMedium: 'social',
      utmCampaign: null,
      utmTerm: null,
      utmContent: item.id,
    });
  },

  recordItemClick(itemId: string): Promise<unknown> {
    return bioPageRepository.incrementItemClicks(itemId);
  },
};
