import { addLocalDays, fromLocal, toLocal } from '@/shared/lib/zoned-time';
import { formatDayTime } from './portal-calendar';

/*
 * When a client is reminded of posts that wait for their approval, and what they read. No database
 * here: the job, the agency's preview and the tests all use the same rules.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Reminders go out between these hours of the workspace's day. */
const FIRST_HOUR = 10;
const LAST_HOUR = 19;
/** The client was emailed when the post was sent to them, so not again right after that. */
const QUIET_AFTER_SENT_MS = 2 * HOUR_MS;
export const MAX_APPROVAL_REMINDERS = 3;

/** Opens the calendar with every waiting post on screen. */
export const WAITING_POSTS_PATH = '/portal/content?show=waiting';
/** Shown as the sender of the line in the Chat tab. Nobody in the team wrote it. */
export const REMINDER_SENDER = 'Automatic reminder';

export interface WaitingPost {
  group: string;
  publishDate: Date;
  /** Last change of the post: sent to the client, edited, or a note from the client. */
  since: Date;
}

function insideHours(date: Date, timeZone: string): Date {
  const local = toLocal(date, timeZone);
  if (local.hour >= FIRST_HOUR && local.hour < LAST_HOUR) return date;
  const day = local.hour < FIRST_HOUR ? local : addLocalDays(local, 1);
  return fromLocal(day, FIRST_HOUR * 60, timeZone);
}

/**
 * First moment from `from` on when this post is worth a reminder: it has waited a day, or it is
 * planned within a day. A post past its planned time is no longer urgent (a late yes gives it a new
 * slot), so it only counts as waiting.
 */
function dueAt(post: WaitingPost, from: Date, timeZone: string): Date {
  const at = (...times: number[]) =>
    insideHours(new Date(Math.max(from.getTime(), ...times)), timeZone);
  const waited = at(post.since.getTime() + DAY_MS);
  const soon = at(post.publishDate.getTime() - DAY_MS, post.since.getTime() + QUIET_AFTER_SENT_MS);
  return soon < post.publishDate && soon < waited ? soon : waited;
}

/**
 * When the next reminder may go out, or null when there is nothing to remind of. `now` itself means
 * right away. One reminder is about every waiting post, so each post counts the reminders sent
 * since it last changed.
 */
export function nextApprovalReminder(input: {
  posts: readonly WaitingPost[];
  reminders: readonly Date[];
  lastAt: Date | null;
  now: Date;
  timeZone: string;
}): Date | null {
  const { posts, reminders, lastAt, now, timeZone } = input;
  const from = new Date(Math.max(now.getTime(), lastAt ? lastAt.getTime() + DAY_MS : 0));
  const times = posts
    .filter((post) => reminders.filter((sent) => sent > post.since).length < MAX_APPROVAL_REMINDERS)
    .map((post) => dueAt(post, from, timeZone).getTime());
  return times.length > 0 ? new Date(Math.min(...times)) : null;
}

/** True while an email about the same posts would be a second one within a day. */
export function remindedWithinADay(lastAt: Date | null, now: Date): boolean {
  return lastAt !== null && now.getTime() - lastAt.getTime() < DAY_MS;
}

export interface ReminderText {
  subject: string;
  title: string;
  body: string;
  /** Extra line for a login without a password. */
  signInNote: string;
  button: string;
  chat: string;
}

function whenText(posts: readonly { publishDate: Date }[], now: Date, timeZone: string): string {
  const planned = posts
    .map((post) => post.publishDate)
    .filter((date) => date > now)
    .sort((a, b) => a.getTime() - b.getTime());
  const late = posts.length - planned.length;
  if (planned.length === 0) {
    return posts.length === 1
      ? 'Its planned time has passed. It gets a new time when you approve it.'
      : 'Their planned times have passed. Each one gets a new time when you approve it.';
  }
  const first = formatDayTime(timeZone, planned[0]!);
  if (posts.length === 1) return `It is planned for ${first}.`;
  if (late === 0) return `The first is planned for ${first}.`;
  return `The next one is planned for ${first}. ${late} ${
    late === 1 ? 'is past its planned time and gets' : 'are past their planned times and get'
  } a new time when you approve.`;
}

/** Everything a client reads in one reminder. `posts` must not be empty. */
export function approvalReminderText(input: {
  brand: string;
  posts: readonly { publishDate: Date }[];
  now: Date;
  timeZone: string;
  calendarUrl: string;
}): ReminderText {
  const { brand, posts, now, timeZone, calendarUrl } = input;
  const title = `${
    posts.length === 1 ? '1 post is' : `${posts.length} posts are`
  } waiting for your approval`;
  const when = whenText(posts, now, timeZone);
  return {
    subject: `[Client portal] Reminder: ${title}`,
    title,
    body: [
      'Hi,',
      `This is an automatic reminder for ${brand}: ${title}. ${when}`,
      'Open your calendar to approve or to ask for a change.',
    ].join('\n\n'),
    signInNote: 'The button signs you in. It works once and expires after 3 days.',
    button: 'Open calendar',
    chat: `${title}. ${when}\nOpen your calendar: ${calendarUrl}`,
  };
}
