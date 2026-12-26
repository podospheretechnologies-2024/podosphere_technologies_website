import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const redis = vi.hoisted(() => ({ incr: vi.fn(), expire: vi.fn() }));
vi.mock('@/shared/lib/redis', () => ({ redis }));

import { assertRateLimit, assertRateLimitOf } from './rate-limit';

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('assertRateLimitOf', () => {
  it('uses its own numbers, and starts the clock at the first attempt', async () => {
    redis.incr.mockResolvedValueOnce(1).mockResolvedValueOnce(3).mockResolvedValueOnce(4);
    await assertRateLimitOf('key', 3, 60, 'Too many');
    await assertRateLimitOf('key', 3, 60, 'Too many');
    expect(redis.expire.mock.calls).toEqual([['key', 60]]);
    await expect(assertRateLimitOf('key', 3, 60, 'Too many')).rejects.toMatchObject({
      status: 429,
      message: 'Too many',
    });
  });

  it('keeps 10 in 15 minutes for the callers without numbers', async () => {
    redis.incr.mockResolvedValueOnce(1).mockResolvedValueOnce(11);
    await assertRateLimit('key', 'Too many');
    expect(redis.expire).toHaveBeenCalledWith('key', 900);
    await expect(assertRateLimit('key', 'Too many')).rejects.toMatchObject({ status: 429 });
  });

  it('lets people through when Redis fails or does not answer', async () => {
    redis.incr.mockRejectedValueOnce(new Error('down'));
    await assertRateLimitOf('key', 3, 60, 'Too many');
    vi.useFakeTimers();
    redis.incr.mockReturnValueOnce(new Promise(() => {}));
    const waiting = assertRateLimitOf('key', 3, 60, 'Too many');
    await vi.advanceTimersByTimeAsync(500);
    await waiting;
    vi.useRealTimers();
  });

  it('still ends a count that Redis stored after we stopped waiting', async () => {
    vi.useFakeTimers();
    let answer: (used: number) => void = () => {};
    redis.incr.mockReturnValueOnce(new Promise<number>((resolve) => (answer = resolve)));
    const waiting = assertRateLimitOf('key', 3, 60, 'Too many');
    await vi.advanceTimersByTimeAsync(500);
    await waiting;
    answer(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(redis.expire).toHaveBeenCalledWith('key', 60);
    vi.useRealTimers();
  });
});
