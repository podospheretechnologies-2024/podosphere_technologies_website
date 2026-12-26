import { describe, expect, it } from 'vitest';
import {
  approvalReminderText,
  nextApprovalReminder,
  remindedWithinADay,
} from './approval-reminder';

const timeZone = 'Asia/Kolkata';
/** A moment on the clock in India. */
const ist = (text: string) => new Date(`${text.replace(' ', 'T')}:00+05:30`);

const next = (
  post: { since: string; planned: string },
  now: string,
  extra: { last?: string; reminders?: string[]; timeZone?: string } = {}
) =>
  nextApprovalReminder({
    posts: [{ group: 'a', publishDate: ist(post.planned), since: ist(post.since) }],
    reminders: (extra.reminders ?? []).map(ist),
    lastAt: extra.last ? ist(extra.last) : null,
    now: ist(now),
    timeZone: extra.timeZone ?? timeZone,
  });

describe('when a client is reminded', () => {
  const farAway = { since: '2026-12-26 12:00', planned: '2027-01-04 19:30' };

  it('after the post has waited a day, not before', () => {
    expect(next(farAway, '2026-12-26 15:00')).toEqual(ist('2026-12-27 12:00'));
    expect(next(farAway, '2026-12-27 12:00')).toEqual(ist('2026-12-27 12:00'));
  });

  it('earlier when the post is planned within a day', () => {
    const soon = { since: '2026-12-26 09:00', planned: '2026-12-27 18:30' };
    expect(next(soon, '2026-12-26 15:00')).toEqual(ist('2026-12-26 18:30'));
    expect(next(soon, '2026-12-26 18:40')).toEqual(ist('2026-12-26 18:40'));
  });

  it('not in the first two hours: the client was just emailed', () => {
    const today = { since: '2026-12-26 12:00', planned: '2026-12-26 18:00' };
    expect(next(today, '2026-12-26 12:30')).toEqual(ist('2026-12-26 14:00'));
  });

  it('a post past its planned time only counts as waiting', () => {
    const late = { since: '2026-12-26 11:00', planned: '2026-12-26 12:00' };
    expect(next(late, '2026-12-26 15:00')).toEqual(ist('2026-12-27 11:00'));
  });

  it.each([
    ['2026-12-28 09:59', '2026-12-28 10:00'],
    ['2026-12-28 10:00', '2026-12-28 10:00'],
    ['2026-12-28 18:59', '2026-12-28 18:59'],
    ['2026-12-28 19:00', '2026-12-29 10:00'],
  ])('only between 10:00 and 19:00: %s becomes %s', (now, expected) => {
    expect(next(farAway, now)).toEqual(ist(expected));
  });

  it("uses the workspace's time zone", () => {
    // 11:00 in India is 05:30 in London.
    expect(next(farAway, '2026-12-28 11:00', { timeZone: 'Europe/London' })).toEqual(
      new Date('2026-12-28T10:00:00Z')
    );
  });

  it('at most once in 24 hours', () => {
    const last = '2026-12-28 11:00';
    expect(next(farAway, '2026-12-29 10:59', { last, reminders: [last] })).toEqual(
      ist('2026-12-29 11:00')
    );
  });

  it('at most 3 times for the same posts, and again once a post is new or changed', () => {
    const reminders = ['2026-12-27 12:00', '2026-12-28 12:00', '2026-12-29 12:00'];
    const last = reminders[2];
    expect(next(farAway, '2026-12-31 12:00', { last, reminders })).toBeNull();
    const changed = { ...farAway, since: '2026-12-29 15:00' };
    expect(next(changed, '2026-12-31 12:00', { last, reminders })).toEqual(ist('2026-12-31 12:00'));
  });

  it('never when nothing waits', () => {
    expect(
      nextApprovalReminder({ posts: [], reminders: [], lastAt: null, now: new Date(), timeZone })
    ).toBeNull();
  });
});

describe('what the client reads', () => {
  const text = (...planned: string[]) =>
    approvalReminderText({
      brand: 'Aroma',
      posts: planned.map((date) => ({ publishDate: ist(date) })),
      now: ist('2026-12-26 10:05'),
      timeZone,
      calendarUrl: 'https://app.test/portal/content?show=waiting',
    });

  it('names how many wait and the first planned time', () => {
    const { subject, body, chat } = text(
      '2027-01-06 10:00',
      '2027-01-04 19:30',
      '2027-01-08 10:00'
    );
    expect(subject).toBe('[Client portal] Reminder: 3 posts are waiting for your approval');
    expect(body).toBe(
      'Hi,\n\nThis is an automatic reminder for Aroma: 3 posts are waiting for your approval. The first is planned for Mon 4 Jan, 7:30 pm.\n\nOpen your calendar to approve or to ask for a change.'
    );
    expect(chat).toBe(
      '3 posts are waiting for your approval. The first is planned for Mon 4 Jan, 7:30 pm.\nOpen your calendar: https://app.test/portal/content?show=waiting'
    );
  });

  it('is right for one post and for posts past their planned time', () => {
    expect(text('2027-01-04 19:30').chat).toContain(
      '1 post is waiting for your approval. It is planned for Mon 4 Jan, 7:30 pm.'
    );
    expect(text('2026-12-25 19:30').chat).toContain(
      'Its planned time has passed. It gets a new time when you approve it.'
    );
    expect(text('2026-12-25 19:30', '2027-01-04 19:30').chat).toContain(
      'The next one is planned for Mon 4 Jan, 7:30 pm. 1 is past its planned time and gets a new time when you approve.'
    );
  });
});

it('knows a reminder of today', () => {
  const now = ist('2026-12-26 12:00');
  expect(remindedWithinADay(null, now)).toBe(false);
  expect(remindedWithinADay(ist('2026-12-25 12:01'), now)).toBe(true);
  expect(remindedWithinADay(ist('2026-12-25 12:00'), now)).toBe(false);
});
