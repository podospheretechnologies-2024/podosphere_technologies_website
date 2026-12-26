import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ SHOPIFY_API_VERSION: '2026-07' }) }));
vi.mock('@/shared/lib/crypto', () => ({
  encrypt: (v: string) => `enc(${v})`,
  decrypt: (v: string) => v.replace(/^enc\((.*)\)$/, '$1'),
  randomToken: () => 'owner-1',
}));

const h = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  locks: new Map<string, string>(),
  fetch: vi.fn(),
}));

vi.mock('@/shared/server/public-fetch', () => ({ fetchPublicUrl: h.fetch }));
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    set: async (key: string, value: string) => {
      if (h.locks.has(key)) return null;
      h.locks.set(key, value);
      return 'OK';
    },
    get: async (key: string) => h.locks.get(key) ?? null,
    del: async (key: string) => Number(h.locks.delete(key)),
  },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialShopifyStore: {
      findUnique: async () => (h.row ? { ...h.row } : null),
      update: async ({ data }: { data: object }) => Object.assign(h.row!, data),
      updateMany: async ({ where, data }: { where: { refreshTokenEncrypted: string }; data: object }) => {
        if (h.row!.refreshTokenEncrypted !== where.refreshTokenEncrypted) return { count: 0 };
        Object.assign(h.row!, data);
        return { count: 1 };
      },
    },
  },
}));

import { exchangeAuthorizationCode, describeForbidden, shopifyGraphql } from './shopify.client';
import { resolveStoreToken, withTokenLock } from './shopify-token';

const PAST = new Date(Date.now() - 1000);
const PAIR = { access_token: 'new', expires_in: 3600, refresh_token: 'refresh-2', refresh_token_expires_in: 7776000 };
type Store = Parameters<typeof resolveStoreToken>[0];

function store(over: Record<string, unknown> = {}): Store {
  h.row = {
    id: 's1',
    shopDomain: 'demo-store.myshopify.com',
    authMode: 'oauth',
    accessTokenEncrypted: 'enc(old)',
    clientId: 'client-1',
    clientSecretEncrypted: 'enc(secret)',
    tokenExpiresAt: PAST,
    refreshTokenEncrypted: 'enc(refresh-1)',
    refreshTokenExpiresAt: null,
    ...over,
  };
  return { ...h.row } as Store;
}
const answer = (status: number, body: unknown) => ({
  response: new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
});
const sent = (call = 0) => new URLSearchParams((h.fetch.mock.calls[call]![1] as { body: string }).body);

beforeEach(() => {
  h.fetch.mockReset();
  h.locks.clear();
});

describe('exchangeAuthorizationCode', () => {
  it('asks for an expiring token and keeps its refresh token', async () => {
    h.fetch.mockResolvedValue(answer(200, { ...PAIR, scope: 'read_orders' }));
    const token = await exchangeAuthorizationCode('demo-store.myshopify.com', 'client-1', 'secret', 'code-1');
    expect(sent().get('expiring')).toBe('1');
    expect(sent().get('code')).toBe('code-1');
    expect(token).toMatchObject({ accessToken: 'new', refreshToken: 'refresh-2', scope: 'read_orders' });
    // Renewed five minutes early.
    expect(token.expiresAt!.getTime()).toBeLessThan(Date.now() + 3301 * 1000);
    expect(token.refreshExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 89 * 86400 * 1000);
  });

  it('still accepts a token without an end', async () => {
    h.fetch.mockResolvedValue(answer(200, { access_token: 'forever' }));
    expect(await exchangeAuthorizationCode('demo-store.myshopify.com', 'c', 's', 'x')).toMatchObject({
      expiresAt: null,
      refreshToken: null,
      refreshExpiresAt: null,
    });
  });
});

describe('resolveStoreToken for an approved store', () => {
  it('uses a token without an end as it is', async () => {
    expect(await resolveStoreToken(store({ tokenExpiresAt: null, refreshTokenEncrypted: null }))).toBe('old');
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('renews an ended token once and saves the new pair', async () => {
    h.fetch.mockResolvedValue(answer(200, PAIR));
    expect(await resolveStoreToken(store())).toBe('new');
    expect(Object.fromEntries(sent())).toEqual({
      client_id: 'client-1',
      client_secret: 'secret',
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
    });
    expect(h.row).toMatchObject({ accessTokenEncrypted: 'enc(new)', refreshTokenEncrypted: 'enc(refresh-2)' });
    expect(h.locks.size).toBe(0);
  });

  it('asks Shopify only once when two callers need the token together', async () => {
    const stale = store();
    h.fetch.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return answer(200, PAIR);
    });
    expect(await Promise.all([resolveStoreToken(stale), resolveStoreToken(stale)])).toEqual(['new', 'new']);
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not overwrite a store that was connected again meanwhile', async () => {
    const stale = store();
    h.fetch.mockImplementation(async () => {
      Object.assign(h.row!, { accessTokenEncrypted: 'enc(again)', refreshTokenEncrypted: 'enc(refresh-9)', tokenExpiresAt: null });
      return answer(200, PAIR);
    });
    expect(await resolveStoreToken(stale)).toBe('again');
    expect(h.row).toMatchObject({ accessTokenEncrypted: 'enc(again)', refreshTokenEncrypted: 'enc(refresh-9)' });
  });

  it('asks to connect again when Shopify ended the access, and frees the lock', async () => {
    h.fetch.mockResolvedValue(answer(401, { error: 'invalid_grant' }));
    await expect(resolveStoreToken(store())).rejects.toMatchObject({ isAuthError: true, message: expect.stringMatching(/Connect with Shopify again/) });
    expect(h.row).toMatchObject({ refreshTokenEncrypted: 'enc(refresh-1)' });
    expect(h.locks.size).toBe(0);
  });

  it('does not ask to connect again when the store is only frozen', async () => {
    h.fetch.mockResolvedValue(answer(402, 'frozen'));
    await expect(resolveStoreToken(store())).rejects.toMatchObject({ status: 402, isAuthError: false });
  });

  it('waits while the store is being connected again', async () => {
    const stale = store();
    const connecting = withTokenLock('demo-store.myshopify.com', async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      Object.assign(h.row!, { accessTokenEncrypted: 'enc(again)', tokenExpiresAt: null });
    });
    expect(await resolveStoreToken(stale)).toBe('again');
    await connecting;
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('keeps the pair for the next try when Shopify is down', async () => {
    h.fetch.mockResolvedValue(answer(503, 'down'));
    await expect(resolveStoreToken(store())).rejects.toMatchObject({ status: 503, isAuthError: false });
    expect(h.row).toMatchObject({ refreshTokenEncrypted: 'enc(refresh-1)' });
  });

  it('asks to connect again when there is no refresh token', async () => {
    await expect(resolveStoreToken(store({ refreshTokenEncrypted: null }))).rejects.toMatchObject({ isAuthError: true });
    expect(h.fetch).not.toHaveBeenCalled();
  });
});

describe('Admin API refusals', () => {
  it('tells the three kinds of 403 apart', () => {
    expect(describeForbidden('{"errors":"[API] Non-expiring access tokens are no longer accepted for the Admin API. See ..."}')).toMatch(
      /Connect with Shopify again/
    );
    expect(describeForbidden('[API] This app blocks all Admin API requests made with its access tokens.')).toMatch(/IP allowlist/);
    expect(describeForbidden('')).toMatch(/permission/);
  });

  it('reports a throttled query as a rate limit', async () => {
    h.fetch.mockResolvedValue(answer(200, { errors: [{ message: 'Rate limited.', extensions: { code: 'THROTTLED' } }] }));
    await expect(shopifyGraphql('demo-store.myshopify.com', 't', '{ shop { name } }')).rejects.toMatchObject({ status: 429 });
  });
});
