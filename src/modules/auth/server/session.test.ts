import { beforeEach, describe, expect, it, vi } from 'vitest';

const jar = new Map<string, string>();

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
    set: (name: string, value: string) => jar.set(name, value),
    delete: (name: string) => jar.delete(name),
  }),
}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ SESSION_SECRET: 'x'.repeat(32) }) }));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));

import { createSession, destroySession, SESSION_COOKIE } from './session';

describe('login session cookies', () => {
  beforeEach(() => {
    jar.clear();
    jar.set('podo_client', 'client-of-the-last-login');
    jar.set('podo_impersonate', 'user-of-the-last-login');
  });

  it('starts a login without the picks of the one before', async () => {
    await createSession('user-1', 'org-1');
    expect([...jar.keys()]).toEqual([SESSION_COOKIE]);
  });

  it('leaves nothing behind on logout', async () => {
    jar.set(SESSION_COOKIE, 'token');
    await destroySession();
    expect(jar.size).toBe(0);
  });
});
