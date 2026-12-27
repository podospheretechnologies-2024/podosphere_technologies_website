import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ SESSION_SECRET: 'x'.repeat(40), APP_URL: 'http://localhost:4000' }),
}));
vi.mock('@/shared/server/mailer', () => ({ sendEmail: vi.fn() }));
vi.mock('bcryptjs', () => ({
  default: {
    hash: async () => 'dummy',
    compare: async (password: string) => password === 'right',
  },
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    user: { findFirst: vi.fn() },
    clientApprover: { findMany: vi.fn(), update: vi.fn() },
  },
}));

/** Runs the limiter's two scripts on a Map: count one, or take one back when the key exists. */
const counters = new Map<string, number>();
const evalScript = vi.fn(async (script: string, _keys: number, key: string): Promise<number> => {
  if (script.includes("'INCR'")) counters.set(key, (counters.get(key) ?? 0) + 1);
  else if (counters.has(key)) counters.set(key, counters.get(key)! - 1);
  return counters.get(key) ?? 0;
});
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    eval: (script: string, keys: number, key: string) => evalScript(script, keys, key),
  },
}));

import { portalAuthService } from '@/modules/social/server/portal/portal-auth.service';
import { prisma } from '@/shared/lib/prisma';
import { releaseRateLimit } from '@/shared/server/rate-limit';
import { authService } from './auth.service';

const teamLogin = (password: string, email = 'a@example.com', ip = '192.0.2.1') =>
  authService.login({ email, password }, { ip });
const clientLogin = (password: string, email = 'a@example.com', ip = '192.0.2.1') =>
  portalAuthService.login({ email, password, rememberMe: false }, { host: null, ip });

beforeEach(() => {
  counters.clear();
  const row = { id: 'u1', passwordHash: 'h' };
  vi.mocked(prisma.user.findFirst).mockResolvedValue(row as never);
  vi.mocked(prisma.clientApprover.findMany).mockResolvedValue([row] as never);
  vi.mocked(prisma.clientApprover.update).mockResolvedValue(row as never);
});

describe.each([
  ['team', teamLogin],
  ['client', clientLogin],
])('%s login limit', (_name, login) => {
  it('blocks an email after 10 wrong passwords, even with the right one', async () => {
    for (let i = 0; i < 10; i++) {
      await expect(login('wrong', 'a@example.com', `192.0.2.${i}`)).rejects.toMatchObject({
        status: 401,
      });
    }
    await expect(login('right', 'a@example.com', '192.0.2.99')).rejects.toMatchObject({
      status: 429,
    });
    await expect(login('right', 'b@example.com', '192.0.2.99')).resolves.toBeTruthy();
  });

  it('blocks an IP after 50 wrong passwords', async () => {
    for (let i = 0; i < 50; i++) {
      await expect(login('wrong', `u${i}@example.com`)).rejects.toMatchObject({ status: 401 });
    }
    await expect(login('wrong', 'other@example.com')).rejects.toMatchObject({ status: 429 });
  });

  it('does not count correct logins, so one office IP can sign in often', async () => {
    for (let i = 0; i < 60; i++) await expect(login('right')).resolves.toBeTruthy();
    expect([...counters.values()]).toEqual([0, 0]);
  });

  it.each([
    ['refuses commands', () => Promise.reject(new Error('down'))],
    ['never answers', () => new Promise<number>(() => undefined)],
  ])('still signs in within seconds while Redis %s', async (_case, answer) => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const normal = evalScript.getMockImplementation()!;
    evalScript.mockImplementation(answer);
    try {
      const result = login('right');
      await vi.advanceTimersByTimeAsync(2000);
      await expect(result).resolves.toBeTruthy();
      expect(log).toHaveBeenCalled();
    } finally {
      evalScript.mockImplementation(normal);
      log.mockRestore();
      vi.useRealTimers();
    }
  });
});

it('releasing an expired counter does not create a new one', async () => {
  await releaseRateLimit('gone');
  expect(counters.has('gone')).toBe(false);
});
