import { ApiError, apiFetch } from '@/shared/lib/fetcher';
import { APPROVE_MANY_MAX } from '../config/portal-post-states';
import type { PortalPostItem, PortalPostMedia } from '../types/portal-content';
import type { ClientNote } from './client-notes';
import { formatDayTime } from './portal-calendar';

const POSTS_ROUTE = '/api/approver/posts';

export function portalContentRoute(month: string): string {
  return `/api/portal/content?month=${month}`;
}

/** `movedTo` is the new time in words when the post was approved after its planned time. */
interface Decision {
  movedTo?: string;
}

export interface ApproveResult extends Decision {
  group: string;
  ok: boolean;
  publishDate?: string;
  error?: string;
}

function post<T>(url: string, body: object): Promise<T> {
  return apiFetch<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const postRoute = (group: string) => `${POSTS_ROUTE}/${encodeURIComponent(group)}`;

/** A post the client is asked about, in the version they have on screen. */
export type PostToApprove = Pick<PortalPostItem, 'version'> & { group: string };

export function approvePost({ group, version }: PostToApprove): Promise<Decision> {
  return post(postRoute(group), { action: 'approve', version });
}

export function askForChange(group: string, reason: string, slide?: number): Promise<Decision> {
  return post(postRoute(group), { action: 'reject', reason, ...(slide ? { slide } : {}) });
}

export function leaveNote(group: string, note: string): Promise<{ notes: ClientNote[] }> {
  return post(postRoute(group), { action: 'note', note });
}

/** The server has another version than the one that was approved. */
export function isChanged(error: unknown): boolean {
  return error instanceof ApiError && error.status === 412;
}

/** There is nothing left to answer: the agency took the post back, or it already has a yes. */
export function isGone(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 409);
}

export function decisionError(error: unknown): string {
  return error instanceof ApiError ? error.message : 'That did not work. Please try again.';
}

async function approveOneByOne(posts: PostToApprove[]): Promise<ApproveResult[]> {
  const results: ApproveResult[] = [];
  for (const item of posts) {
    const { group } = item;
    try {
      results.push({ group, ok: true, ...(await approvePost(item)) });
    } catch (error) {
      results.push({ group, ok: false, error: decisionError(error) });
    }
  }
  return results;
}

async function approveBatch(posts: PostToApprove[]): Promise<ApproveResult[]> {
  try {
    const { results } = await post<{ results: ApproveResult[] }>(`${POSTS_ROUTE}/approve-many`, {
      posts: posts.map(({ group, version }) => ({ group, version })),
    });
    return results;
  } catch (error) {
    // A server without this route takes "approve-many" for the id of a post and refuses the body.
    // Nothing was approved then, so each post is sent on its own.
    if (error instanceof ApiError && [400, 404, 405].includes(error.status)) {
      return approveOneByOne(posts);
    }
    return posts.map(({ group }) => ({ group, ok: false, error: decisionError(error) }));
  }
}

/** One result per post. Never two requests at once: late posts are given the next free day. */
export async function approveMany(posts: PostToApprove[]): Promise<ApproveResult[]> {
  const results: ApproveResult[] = [];
  for (let start = 0; start < posts.length; start += APPROVE_MANY_MAX) {
    results.push(...(await approveBatch(posts.slice(start, start + APPROVE_MANY_MAX))));
  }
  return results;
}

/** Every file of a post once, over all channels: slides, videos and files of follow-up posts. */
export function postFiles({ channels }: Pick<PortalPostItem, 'channels'>): PortalPostMedia[] {
  const files = channels.flatMap((channel) =>
    [channel, ...channel.comments].flatMap((part) => part.media)
  );
  return [...new Map(files.map((file) => [file.url, file])).values()];
}

/** Slides of the longest carousel, 0 when no channel has one. */
export function slideCount({ channels }: Pick<PortalPostItem, 'channels'>): number {
  const longest = Math.max(0, ...channels.map((channel) => channel.media.length));
  return longest > 1 ? longest : 0;
}

/** "5 slides, 1 is a video", "1 video, as a story". Said before a yes, because a list shows only one picture. */
export function filesText(item: Pick<PortalPostItem, 'channels'>): string {
  const files = postFiles(item);
  const videos = files.filter((file) => file.type === 'video').length;
  const slides = slideCount(item);
  if (files.length === 0) return 'Text only';
  // Different files on every channel, or in follow-up posts: count files, not slides.
  if (slides === files.length) {
    if (videos === 0) return `${slides} slides`;
    return videos === slides
      ? `${slides} slides, all videos`
      : `${slides} slides, ${videos} ${videos === 1 ? 'is a video' : 'are videos'}`;
  }
  const count = (amount: number, one: string) => `${amount} ${amount === 1 ? one : `${one}s`}`;
  const [{ format }] = files;
  const shown = format !== 'post' && files.every((file) => file.format === format);
  const parts = [
    files.length > videos && count(files.length - videos, 'picture'),
    videos > 0 && count(videos, 'video'),
  ].filter(Boolean);
  return `${parts.join(' and ')}${shown ? `, as a ${format}` : ''}`;
}

/** What the client reads after a yes. */
export function approvedText(
  item: Pick<PortalPostItem, 'date'>,
  { publishDate, movedTo }: Pick<ApproveResult, 'publishDate' | 'movedTo'>,
  { now, timeZone }: { now: string; timeZone: string }
): string {
  const changed = publishDate && Date.parse(publishDate) !== Date.parse(item.date);
  const newTime = changed ? formatDayTime(timeZone, publishDate) : movedTo;
  if (newTime) return `Approved. The planned time had passed, so it will go out on ${newTime}.`;
  if (Date.parse(item.date) <= Date.parse(now)) return 'Approved. It goes out in a few minutes.';
  return `Approved. Will go out on ${formatDayTime(timeZone, item.date)}.`;
}
