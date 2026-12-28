import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { redis } from '@/shared/lib/redis';
import { BIO_LIMITS, BIO_PRICE_REFRESH_MS, BIO_PRICE_WAIT_MS } from '../../config/bio';
import { productSnapshot } from '../../lib/bio-items';
import { canReadProducts, getProduct } from '../growth/shopify-products';
import { bioPageRepository } from './bio-page.repository';

/**
 * Also how long a page waits after a try that failed, so it is never given back early: a busy page
 * must not ask a busy shop again on every visit.
 */
const LOCK_SECONDS = 5 * 60;
/** Products that are read at the same time, so a visit seldom waits for one after the other. */
const TOGETHER = 4;

async function lock(bioPageId: string): Promise<boolean> {
  const key = `social:bio-prices:${bioPageId}`;
  return (await redis.set(key, '1', 'EX', LOCK_SECONDS, 'NX')) !== null;
}

/**
 * Reads the old prices of one page again from its shop; false when another visit did that lately.
 * When the shop does not answer, the prices stay as they are and the page stops showing them by
 * itself.
 */
export async function refreshPrices(bioPageId: string): Promise<boolean> {
  if (!(await lock(bioPageId))) return false;
  await readPrices(bioPageId);
  return true;
}

/** Pages whose prices this server reads right now. */
const running = new Set<string>();

/**
 * Lets one visit wait a moment for new prices. Says whether the page has to be read again; every
 * other visit, and every failure, gets a quick no. `keepAlive` is given the work that goes on when
 * the moment is over.
 */
export async function awaitPrices(
  bioPageId: string,
  keepAlive: (work: Promise<unknown>) => void
): Promise<boolean> {
  // The lock already lets only one visit through, but not quickly while Redis is down.
  if (running.has(bioPageId)) return false;
  running.add(bioPageId);
  const work = refreshPrices(bioPageId)
    .catch((error) => {
      console.warn('[bio-page] could not refresh prices', error);
      return false;
    })
    .finally(() => running.delete(bioPageId));
  keepAlive(work);
  let timer: NodeJS.Timeout | undefined;
  // Too slow is a yes too: some of the prices may be in already.
  const tooSlow = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), BIO_PRICE_WAIT_MS);
  });
  const answer = await Promise.race([work, tooSlow]);
  clearTimeout(timer);
  return answer;
}

async function readPrices(bioPageId: string): Promise<void> {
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

  async function readOne(productId: string) {
    const product = await getProduct(store!, productId);
    for (const item of items.filter((entry) => entry.productId === productId)) {
      if (!product) {
        const priceCheckedAt = new Date(now).toISOString();
        await bioPageRepository.updateFacts(item, { active: false, priceCheckedAt });
        continue;
      }
      const { targetUrl, ...facts } = productSnapshot(product, item.variantId, now);
      // An address that is gone is not taken over.
      const change = facts.active ? { ...facts, targetUrl } : facts;
      await bioPageRepository.updateFacts(item, change);
    }
  }

  const productIds = [...new Set(items.map((item) => item.productId!))];
  for (let at = 0; at < Math.min(productIds.length, BIO_LIMITS.products); at += TOGETHER) {
    await Promise.all(productIds.slice(at, at + TOGETHER).map(readOne));
  }
}
