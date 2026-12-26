import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { decrypt, encrypt, randomToken } from '@/shared/lib/crypto';
import { redis } from '@/shared/lib/redis';
import type { SocialShopifyStore } from '@/generated/prisma/client';
import { ShopifyApiError, exchangeClientCredentials, refreshOfflineToken } from './shopify.client';

const LOCK_PREFIX = 'social:shopify-refresh:';
/** Longer than the 30 second limit of the request to Shopify that runs under the lock. */
const LOCK_SECONDS = 60;
const WAIT_MS = 500;
const MAX_WAITS = 70;

const isCurrent = (expiresAt: Date | null) => Boolean(expiresAt && expiresAt.getTime() > Date.now());

/** Fresh Admin API token for a store; renews tokens that expire. */
export async function resolveStoreToken(store: SocialShopifyStore): Promise<string> {
  if (store.authMode === 'client_credentials') {
    if (isCurrent(store.tokenExpiresAt) && store.accessTokenEncrypted) return decrypt(store.accessTokenEncrypted);
    if (!store.clientId || !store.clientSecretEncrypted) {
      throw new ShopifyApiError('Client ID / secret missing. Connect the store again.', 401, true);
    }
    const fresh = await exchangeClientCredentials(store.shopDomain, store.clientId, decrypt(store.clientSecretEncrypted));
    await prisma.socialShopifyStore.update({
      where: { id: store.id },
      data: { accessTokenEncrypted: encrypt(fresh.accessToken), tokenExpiresAt: fresh.expiresAt },
    });
    return fresh.accessToken;
  }
  if (!store.accessTokenEncrypted) throw new ShopifyApiError('No access token saved. Connect again.', 401, true);
  if (store.authMode === 'oauth' && store.tokenExpiresAt && !isCurrent(store.tokenExpiresAt)) {
    return renewOAuthToken(store.id);
  }
  return decrypt(store.accessTokenEncrypted);
}

/**
 * Renews the token pair of an approved store. The website and the background worker can both need
 * it at the same moment, and using a newer pair retires the older one, so only one of them asks
 * Shopify; the other waits and reads what was saved.
 */
async function renewOAuthToken(storeId: string): Promise<string> {
  const key = `${LOCK_PREFIX}${storeId}`;
  const owner = randomToken(12);
  for (let waits = 0; waits < MAX_WAITS; waits += 1) {
    const locked = await redis.set(key, owner, 'EX', LOCK_SECONDS, 'NX');
    const store = await prisma.socialShopifyStore.findUnique({ where: { id: storeId } });
    if (!store?.accessTokenEncrypted) {
      if (locked) await redis.del(key);
      throw new ShopifyApiError('This store was disconnected. Connect it again.', 401, true);
    }
    if (locked) {
      try {
        return await renewLocked(store);
      } finally {
        if ((await redis.get(key)) === owner) await redis.del(key);
      }
    }
    if (!store.tokenExpiresAt || isCurrent(store.tokenExpiresAt)) return decrypt(store.accessTokenEncrypted);
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  }
  throw new ShopifyApiError('The Shopify access is being renewed. Try again in a minute.', 503);
}

async function renewLocked(store: SocialShopifyStore): Promise<string> {
  // Someone else renewed it, or the store was connected again, between our read and the lock.
  if (!store.tokenExpiresAt || isCurrent(store.tokenExpiresAt)) return decrypt(store.accessTokenEncrypted!);
  if (!store.refreshTokenEncrypted || !store.clientId || !store.clientSecretEncrypted) {
    throw new ShopifyApiError(
      'The Shopify approval has expired. Press Connect with Shopify again in Growth → Setup.',
      401,
      true
    );
  }
  const fresh = await refreshOfflineToken(
    store.shopDomain,
    store.clientId,
    decrypt(store.clientSecretEncrypted),
    decrypt(store.refreshTokenEncrypted)
  );
  // Only over the pair we started from: a store connected again meanwhile keeps its new approval.
  await prisma.socialShopifyStore.updateMany({
    where: { id: store.id, refreshTokenEncrypted: store.refreshTokenEncrypted },
    data: {
      accessTokenEncrypted: encrypt(fresh.accessToken),
      tokenExpiresAt: fresh.expiresAt,
      refreshTokenEncrypted: fresh.refreshToken ? encrypt(fresh.refreshToken) : store.refreshTokenEncrypted,
      refreshTokenExpiresAt: fresh.refreshExpiresAt ?? store.refreshTokenExpiresAt,
    },
  });
  return fresh.accessToken;
}
