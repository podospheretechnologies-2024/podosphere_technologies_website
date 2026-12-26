import 'server-only';
import { addLocalDays, localDayKey, toLocal } from '@/shared/lib/zoned-time';
import { prisma } from '@/shared/lib/prisma';
import { getUpcomingOccasions } from '../../config/festival-calendar';
import type { PlanWeek } from './weekly-plan.schedule';

const DAYS_IN_WEEK = 7;
/** From this many days with posts on, the week counts as planned by someone else. */
const BUSY_WEEK_DAYS = 3;
const WEEK_POST_TEXT_LENGTH = 120;
const PUBLISHED_CAPTIONS = 10;
const PUBLISHED_CAPTION_LENGTH = 200;

/** One channel's post that is already in the week, whoever made it. */
export interface WeekPost {
  group: string;
  integrationId: string;
  channelName: string;
  /** 0 = Monday … 6 = Sunday, in the workspace time zone. */
  dayOffset: number;
  text: string;
}

function shorten(text: string, maxLength: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > maxLength ? `${line.slice(0, maxLength - 3).trimEnd()}...` : line;
}

function weekDayKeys(week: PlanWeek): string[] {
  return Array.from({ length: DAYS_IN_WEEK }, (_, offset) =>
    localDayKey(addLocalDays(week.monday, offset))
  );
}

/** A calendar day in words, e.g. "4 Jan" or "Mon, 4 Jan". */
function dayLabel(dayKey: string, withWeekday = false): string {
  return new Date(`${dayKey}T00:00:00Z`).toLocaleDateString('en-IN', {
    ...(withWeekday ? { weekday: 'short' as const } : {}),
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function weekLabel(week: PlanWeek): string {
  return dayLabel(localDayKey(week.monday));
}

/** Every post of the client in that week: any tag, any state, made by hand, CSV, sheet or AI. */
export async function loadWeekPosts(
  organizationId: string,
  customerId: string,
  week: PlanWeek,
  timeZone: string
): Promise<WeekPost[]> {
  const rows = await prisma.socialPost.findMany({
    where: {
      organizationId,
      customerId,
      deletedAt: null,
      parentPostId: null,
      publishDate: { gte: week.start, lt: week.end },
    },
    select: {
      group: true,
      integrationId: true,
      publishDate: true,
      content: true,
      description: true,
      integration: { select: { name: true } },
    },
    orderBy: { publishDate: 'asc' },
  });

  const dayKeys = weekDayKeys(week);
  return rows.map((row) => ({
    group: row.group,
    integrationId: row.integrationId,
    channelName: row.integration.name,
    dayOffset: dayKeys.indexOf(localDayKey(toLocal(row.publishDate, timeZone))),
    text: shorten(row.content || row.description || '', WEEK_POST_TEXT_LENGTH) || '(media only)',
  }));
}

function countDays(posts: readonly WeekPost[]): number {
  return new Set(posts.map((post) => post.dayOffset)).size;
}

/** Why the week needs no AI plan, or null while there are enough gaps to fill. */
export function busyWeekReason(week: PlanWeek, posts: readonly WeekPost[]): string | null {
  const days = countDays(posts);
  return days >= BUSY_WEEK_DAYS
    ? `The week of ${weekLabel(week)} already has posts on ${days} days.`
    : null;
}

export function freeDays(posts: readonly WeekPost[]): number {
  return DAYS_IN_WEEK - countDays(posts);
}

export function isDayTaken(
  posts: readonly WeekPost[],
  integrationId: string,
  dayOffset: number
): boolean {
  return posts.some((post) => post.integrationId === integrationId && post.dayOffset === dayOffset);
}

/** The posts already in the week, one line per post with all its channels. */
export function weekPostsFact(week: PlanWeek, posts: readonly WeekPost[]): string {
  const dayKeys = weekDayKeys(week);
  const byPost = new Map<string, { post: WeekPost; channels: string[] }>();
  for (const post of posts) {
    const key = `${post.group}:${post.dayOffset}`;
    const entry = byPost.get(key);
    if (entry) entry.channels.push(post.channelName);
    else byPost.set(key, { post, channels: [post.channelName] });
  }
  return [...byPost.values()]
    .map(
      ({ post, channels }) =>
        `dayOffset ${post.dayOffset} (${dayLabel(dayKeys[post.dayOffset], true)}) on ${channels.join(', ')}: ${post.text}`
    )
    .join('\n');
}

/** India occasions that fall in the week. Only names and days: the plan must not promise offers. */
export function weekOccasionsFact(week: PlanWeek): string {
  const dayKeys = weekDayKeys(week);
  return getUpcomingOccasions(new Date(`${dayKeys[0]}T00:00:00Z`), DAYS_IN_WEEK - 1)
    .map(
      ({ name, date }) => `dayOffset ${dayKeys.indexOf(date)} (${dayLabel(date, true)}): ${name}`
    )
    .join('\n');
}

/**
 * The client's last published captions, newest first. Posts made outside this app only exist as
 * synced posts, and a post sent to several channels comes back once per channel.
 */
export async function loadPublishedCaptions(
  organizationId: string,
  customerId: string,
  integrationIds: string[]
): Promise<string[]> {
  // Read more than needed, because the same caption can come back several times.
  const take = PUBLISHED_CAPTIONS * 4;
  const [own, synced] = await Promise.all([
    prisma.socialPost.findMany({
      where: {
        organizationId,
        customerId,
        deletedAt: null,
        parentPostId: null,
        state: 'PUBLISHED',
        content: { not: '' },
      },
      select: { content: true, publishDate: true },
      orderBy: { publishDate: 'desc' },
      take,
    }),
    prisma.socialExternalPost.findMany({
      where: { integrationId: { in: integrationIds }, caption: { not: null } },
      select: { caption: true, publishedAt: true },
      orderBy: { publishedAt: 'desc' },
      take,
    }),
  ]);

  const captions = [
    ...own.map((post) => ({ text: post.content, at: post.publishDate })),
    ...synced.map((post) => ({ text: post.caption ?? '', at: post.publishedAt })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map(({ text }) => shorten(text, PUBLISHED_CAPTION_LENGTH))
    .filter(Boolean);
  return [...new Set(captions)].slice(0, PUBLISHED_CAPTIONS);
}
