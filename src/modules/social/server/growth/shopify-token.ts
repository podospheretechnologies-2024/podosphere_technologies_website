import 'server-only';
import { prisma } from '@/shared/lib/prisma';
import { decrypt, encrypt, randomToken } from '@/shared/lib/crypto';
import { redis } from '@/shared/lib/redis';
import type { SocialShopifyStore } from '@/generated/prisma/client';
import { ShopifyApiError, exchangeClientCredentials, refreshOfflineToken } from './shopify.client';

const LOCK_PREFIX = 'social:shopify-refresh:';
/** Longer than the few requests to Shopify (30 seconds each at most) that run under the lock. */
const LOCK_SECONDS = 120;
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
    return renewOAuthToken(store.id, store.shopDomain);
  }
  return decrypt(store.accessTokenEncrypted);
}

/**
 * Runs `work` as the only one that asks Shopify for a token of this store. Getting a token twice at
 * the same moment (website and background worker, or a renewal during "Connect with Shopify") makes
 * Shopify retire one of them. While another holds the lock, `done` can end the wait with its result.
 */
export async function withTokenLock<T>(
  shopDomain: string,
  work: () => Promise<T>,
  done?: () => Promise<T | null>
): Promise<T> {
  const key = `${LOCK_PREFIX}${shopDomain}`;
  const owner = randomToken(12);
  for (let waits = 0; waits < MAX_WAITS; waits += 1) {
    if (await redis.set(key, owner, 'EX', LOCK_SECONDS, 'NX')) {
      try {
        return await work();
      } finally {
        if ((await redis.get(key)) === owner) await redis.del(key);
      }
    }
    const result = await done?.();
    if (result != null) return result;
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  }
  throw new ShopifyApiError('The Shopify access is being renewed. Try again in a minute.', 503);
}

/** The saved token when it still works, null when it has to be renewed. */
function savedToken(store: SocialShopifyStore | null): string | null {
  if (!store?.accessTokenEncrypted) throw new ShopifyApiError('This store was disconnected. Connect it again.', 401, true);
  return !store.tokenExpiresAt || isCurrent(store.tokenExpiresAt) ? decrypt(store.accessTokenEncrypted) : null;
}

/** Renews the token pair of an approved store, or takes the one somebody else just renewed. */
async function renewOAuthToken(storeId: string, shopDomain: string): Promise<string> {
  const reload = () => prisma.socialShopifyStore.findUnique({ where: { id: storeId } });
  return withTokenLock(
    shopDomain,
    async () => {
      const store = await reload();
      const saved = savedToken(store);
      if (saved) return saved;
      if (!store!.refreshTokenEncrypted || !store!.clientId || !store!.clientSecretEncrypted) {
        throw new ShopifyApiError(
          'The Shopify approval has expired. Press Connect with Shopify again in Growth → Setup.',
          401,
          true
        );
      }
      const fresh = await refreshOfflineToken(
        store!.shopDomain,
        store!.clientId,
        decrypt(store!.clientSecretEncrypted),
        decrypt(store!.refreshTokenEncrypted)
      );
      // Only over the pair we started from: a store connected in another way meanwhile keeps its login.
      const { count } = await prisma.socialShopifyStore.updateMany({
        where: { id: store!.id, refreshTokenEncrypted: store!.refreshTokenEncrypted },
        data: {
          accessTokenEncrypted: encrypt(fresh.accessToken),
          tokenExpiresAt: fresh.expiresAt,
          refreshTokenEncrypted: fresh.refreshToken ? encrypt(fresh.refreshToken) : store!.refreshTokenEncrypted,
          refreshTokenExpiresAt: fresh.refreshExpiresAt ?? store!.refreshTokenExpiresAt,
        },
      });
      return count ? fresh.accessToken : (savedToken(await reload()) ?? fresh.accessToken);
    },
    async () => savedToken(await reload())
  );
}
