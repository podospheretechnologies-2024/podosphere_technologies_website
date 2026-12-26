import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('bcryptjs', () => ({
  default: {
    hash: async () => 'dummy',
    compare: async (password: string) => password === 'right',
  },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: { user: { findFirst: vi.fn() } } }));

const counters = new Map<string, number>();
const add = (key: string, step: number) => {
  counters.set(key, (counters.get(key) ?? 0) + step);
  return counters.get(key)!;
};
const redis = {
  incr: vi.fn(async (key: string) => add(key, 1)),
  decr: vi.fn(async (key: string) => add(key, -1)),
  expire: vi.fn(async () => 1),
};
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    incr: (key: string) => redis.incr(key),
    decr: (key: string) => redis.decr(key),
    expire: () => redis.expire(),
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { authService } from './auth.service';

const login = (password: string, email = 'a@example.com', ip = '192.0.2.1') =>
  authService.login({ email, password }, { ip });

describe('team login limit', () => {
  beforeEach(() => {
    counters.clear();
    vi.mocked(prisma.user.findFirst).mockResolvedValue({ id: 'u1', passwordHash: 'h' } as never);
  });

  it('blocks an email after 10 wrong passwords, even with the right one', async () => {
    for (let i = 0; i < 10; i++) {
      await expect(login('wrong', 'a@example.com', `192.0.2.${i}`)).rejects.toMatchObject({
        status: 401,
      });
    }
    await expect(login('right', 'a@example.com', '192.0.2.99')).rejects.toMatchObject({
      status: 429,
    });
    await expect(login('right', 'b@example.com', '192.0.2.99')).resolves.toMatchObject({
      id: 'u1',
    });
  });

  it('blocks an IP that tries many emails', async () => {
    for (let i = 0; i < 10; i++) {
      await expect(login('wrong', `u${i}@example.com`)).rejects.toMatchObject({ status: 401 });
    }
    await expect(login('wrong', 'other@example.com')).rejects.toMatchObject({ status: 429 });
  });

  it('does not count correct logins, so one office IP can sign in often', async () => {
    for (let i = 0; i < 25; i++) await expect(login('right')).resolves.toMatchObject({ id: 'u1' });
  });

  it('still allows a login while Redis is down', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    redis.incr.mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down'));
    await expect(login('right')).resolves.toMatchObject({ id: 'u1' });
    log.mockRestore();
  });
});
