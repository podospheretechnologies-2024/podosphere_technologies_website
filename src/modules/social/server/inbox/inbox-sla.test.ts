import { describe, expect, it } from 'vitest';
import { commentNeedsReply, slaChangeForInbound } from './inbox-sla';

describe('commentNeedsReply', () => {
  it('skips emoji-only and very short reactions', () => {
    for (const text of ['🔥', '❤️❤️', 'nice', 'All the best 🧡'.slice(0, 4), '👍🏽', '!!!', 'wow 😍']) {
      expect(commentNeedsReply(text)).toBe(false);
    }
  });

  it('keeps questions and real messages', () => {
    for (const text of ['price?', 'Is this available in size M', 'What is the price of this', 'Please call me back today']) {
      expect(commentNeedsReply(text)).toBe(true);
    }
  });
});

describe('slaChangeForInbound', () => {
  const due = new Date('2026-12-26T12:00:00Z');
  const earlier = new Date('2026-12-26T09:00:00Z');

  it('starts a new clock when the customer writes again after our answer', () => {
    const thread = { lastDirection: 'outbound', firstResponseAt: earlier, slaDueAt: earlier };
    expect(slaChangeForInbound(thread, true, due)).toEqual({
      slaDueAt: due,
      firstResponseAt: null,
      slaBreachedAt: null,
    });
  });

  it('starts it for a question that follows an emoji after our answer', () => {
    const answered = { lastDirection: 'outbound', firstResponseAt: earlier, slaDueAt: earlier };
    expect(slaChangeForInbound(answered, false, due)).toEqual({});
    const afterEmoji = { ...answered, lastDirection: 'inbound' };
    expect(slaChangeForInbound(afterEmoji, true, due)).toHaveProperty('slaDueAt', due);
  });

  it('does not extend the clock on a second unanswered message', () => {
    const waiting = { lastDirection: 'inbound', firstResponseAt: null, slaDueAt: earlier };
    expect(slaChangeForInbound(waiting, true, due)).toEqual({});
  });

  it('sets a missing clock and leaves new threads to the create branch', () => {
    const noClock = { lastDirection: 'inbound', firstResponseAt: null, slaDueAt: null };
    expect(slaChangeForInbound(noClock, true, due)).toEqual({ slaDueAt: due });
    expect(slaChangeForInbound(null, true, due)).toEqual({});
  });
});
