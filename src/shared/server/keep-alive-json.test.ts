import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { HttpError } from './http-error';
import { keepAliveJson } from './keep-alive-json';

function after<T>(ms: number, run: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(run());
      } catch (error) {
        reject(error);
      }
    }, ms);
  });
}
const fail = () => {
  throw new HttpError(429, 'Budget reached');
};

describe('keepAliveJson', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('answers quick work as usual, with the status of an error', async () => {
    const ok = await keepAliveJson(Promise.resolve({ a: 1 }));
    expect([ok.status, await ok.json()]).toEqual([200, { a: 1 }]);
    const refused = await keepAliveJson(Promise.resolve().then(fail));
    expect([refused.status, await refused.json()]).toEqual([429, { error: 'Budget reached' }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sends something every 15 seconds while the work goes on', async () => {
    const pending = keepAliveJson(after(50_000, () => ({ a: 1 })));
    await vi.advanceTimersByTimeAsync(15_000);
    const text = (await pending).text();
    await vi.advanceTimersByTimeAsync(35_000);
    expect(await text).toBe('   {"a":1}');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('puts a late error in the body', async () => {
    const pending = keepAliveJson(after(20_000, fail));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await (await pending).json()).toEqual({ error: 'Budget reached' });
  });

  it('stops when the browser has gone', async () => {
    const pending = keepAliveJson(after(50_000, () => 1));
    await vi.advanceTimersByTimeAsync(15_000);
    await (await pending).body?.cancel();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
