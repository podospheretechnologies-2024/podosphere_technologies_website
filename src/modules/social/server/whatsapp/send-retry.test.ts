import { describe, expect, it } from 'vitest';
import { isTemporaryGraphFailure, isTemporarySendError, nextWelcomeRetryAt } from './send-retry';

const MINUTE = 60_000;

describe('isTemporaryGraphFailure', () => {
  it('retries rate limits, not unclear errors, bad numbers or templates', () => {
    expect(isTemporaryGraphFailure(400, 130429)).toBe(true);
    expect(isTemporaryGraphFailure(429, undefined)).toBe(true);
    expect(isTemporaryGraphFailure(503, undefined)).toBe(false);
    expect(isTemporaryGraphFailure(400, undefined)).toBe(false);
    for (const code of [1, 2, 100, 190, 131000, 131026, 131047, 132000, 132001]) {
      expect(isTemporaryGraphFailure(400, code)).toBe(false);
    }
  });
});

describe('isTemporarySendError', () => {
  it('accepts marked errors and connections that never opened', () => {
    expect(isTemporarySendError(Object.assign(new Error('busy'), { temporary: true }))).toBe(true);
    const refused = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    expect(isTemporarySendError(refused)).toBe(true);
  });

  it('rejects everything else, also a connection lost after sending', () => {
    expect(isTemporarySendError(new Error('Template not found'))).toBe(false);
    const reset = new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    expect(isTemporarySendError(reset)).toBe(false);
    expect(isTemporarySendError('nope')).toBe(false);
  });
});

describe('nextWelcomeRetryAt', () => {
  it('waits longer each time and gives up after 24 hours', () => {
    const created = new Date('2026-12-26T00:00:00Z');
    let now = new Date(created.getTime() + 1000);
    let tries = 0;
    for (;;) {
      const next = nextWelcomeRetryAt(created, now);
      if (!next) break;
      expect(next.getTime() - now.getTime()).toBeGreaterThanOrEqual(10 * MINUTE);
      expect(next.getTime() - created.getTime()).toBeLessThanOrEqual(24 * 60 * MINUTE);
      now = next;
      tries += 1;
    }
    expect(tries).toBe(8);
  });
});
