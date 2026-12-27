import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const redis = vi.hoisted(() => ({ eval: vi.fn() }));
vi.mock('@/shared/lib/redis', () => ({ redis }));

import { assertRateLimit, assertRateLimitOf } from './rate-limit';

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('assertRateLimitOf', () => {
  it('uses its own numbers', async () => {
    redis.eval.mockResolvedValueOnce(3).mockResolvedValueOnce(4);
    await assertRateLimitOf('key', 3, 60, 'Too many');
    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), 1, 'key', 60);
    await expect(assertRateLimitOf('key', 3, 60, 'Too many')).rejects.toMatchObject({
      status: 429,
      message: 'Too many',
    });
  });

  it('keeps 10 in 15 minutes for the callers without numbers', async () => {
    redis.eval.mockResolvedValueOnce(10).mockResolvedValueOnce(11);
    await assertRateLimit('key', 'Too many');
    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), 1, 'key', 900);
    await expect(assertRateLimit('key', 'Too many')).rejects.toMatchObject({ status: 429 });
  });

  it('lets people through when Redis fails or does not answer', async () => {
    redis.eval.mockRejectedValueOnce(new Error('down'));
    await assertRateLimitOf('key', 3, 60, 'Too many');
    vi.useFakeTimers();
    redis.eval.mockReturnValueOnce(new Promise(() => {}));
    const waiting = assertRateLimitOf('key', 3, 60, 'Too many');
    await vi.advanceTimersByTimeAsync(1000);
    await waiting;
    vi.useRealTimers();
  });
});
