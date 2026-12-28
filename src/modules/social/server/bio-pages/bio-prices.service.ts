import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { BIO_LIMITS, BIO_PRICE_REFRESH_MS } from '../../config/bio';
import { productSnapshot } from '../../lib/bio-items';
import { canReadProducts, getProduct } from '../growth/shopify-products';
import { bioPageRepository } from './bio-page.repository';

/**
 * Also how long a page waits after a try that failed, so it is never given back early: a busy page
 * must not ask a busy shop again on every visit.
 */
const LOCK_SECONDS = 5 * 60;

async function lock(bioPageId: string): Promise<boolean> {
  const key = `social:bio-prices:${bioPageId}`;
  return (await redis.set(key, '1', 'EX', LOCK_SECONDS, 'NX')) !== null;
}

/**
 * Reads the old prices of one page again from its shop. Runs after a visit was answered. When the
 * shop does not answer, the prices stay as they are and the page stops showing them by itself.
 */
export async function refreshPrices(bioPageId: string): Promise<void> {
  if (!(await lock(bioPageId))) return;
  const now = Date.now();
  const items = (await bioPageRepository.listProductItems(bioPageId)).filter(
    ({ priceCheckedAt }) => now - (priceCheckedAt?.getTime() ?? 0) > BIO_PRICE_REFRESH_MS
  );
  const [first] = items;
  if (!first?.customerId) return;
  const store = await prisma.socialShopifyStore.findFirst({
    where: { organizationId: first.organizationId, customerId: first.customerId },
  });
  if (!store || !canReadProducts(store)) return;

  const productIds = [...new Set(items.map((item) => item.productId!))];
  for (const productId of productIds.slice(0, BIO_LIMITS.products)) {
    const product = await getProduct(store, productId);
    for (const item of items.filter((entry) => entry.productId === productId)) {
      if (!product) {
        const priceCheckedAt = new Date(now).toISOString();
        await bioPageRepository.updateFacts(item, { active: false, priceCheckedAt });
        continue;
      }
      const { imageUrl, targetUrl, ...facts } = productSnapshot(product, item.variantId, now);
      await bioPageRepository.updateFacts(item, {
        ...facts,
        // A post keeps its own picture, and nothing keeps an address that is gone.
        ...(item.kind === 'PRODUCT' ? { imageUrl } : {}),
        ...(facts.active ? { targetUrl } : {}),
      });
    }
  }
}
