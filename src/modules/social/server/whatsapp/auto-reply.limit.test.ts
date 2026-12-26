import { describe, expect, it } from 'vitest';
import { AUTO_REPLY_MAX_PER_WINDOW, autoReplyAllowed } from './auto-reply.limit';

const now = new Date('2026-12-26T12:00:00Z');
const sent = (body: string, minutesAgo: number) => ({
  body,
  timestamp: new Date(now.getTime() - minutesAgo * 60_000),
});

describe('autoReplyAllowed', () => {
  it('allows the first reply and a different reply right after', () => {
    expect(autoReplyAllowed([], 'Price list', now)).toBe(true);
    expect(autoReplyAllowed([sent('Hello', 1)], 'Price list', now)).toBe(true);
  });

  it('does not repeat the same reply within two minutes', () => {
    expect(autoReplyAllowed([sent('Price list', 1)], 'Price list', now)).toBe(false);
    expect(autoReplyAllowed([sent('Price list', 3)], 'Price list', now)).toBe(true);
  });

  it('stops after the hourly limit and starts again when the hour is over', () => {
    const replies = Array.from({ length: AUTO_REPLY_MAX_PER_WINDOW }, (_, i) => sent(`r${i}`, 10));
    expect(autoReplyAllowed(replies, 'other', now)).toBe(false);
    expect(autoReplyAllowed(replies.map((r) => sent(r.body, 61)), 'other', now)).toBe(true);
  });
});
