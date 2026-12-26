import { ApiError, apiFetch } from '@/shared/lib/fetcher';
import { APPROVE_MANY_MAX } from '../config/portal-post-states';
import type { PortalPostItem } from '../types/portal-content';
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

export function approvePost(group: string): Promise<Decision> {
  return post(postRoute(group), { action: 'approve' });
}

export function askForChange(group: string, reason: string): Promise<Decision> {
  return post(postRoute(group), { action: 'reject', reason });
}

export function leaveNote(group: string, note: string): Promise<{ notes: ClientNote[] }> {
  return post(postRoute(group), { action: 'note', note });
}

export function decisionError(error: unknown): string {
  if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
    return 'This post is no longer waiting for you. The calendar now shows where it stands.';
  }
  return error instanceof ApiError ? error.message : 'That did not work. Please try again.';
}

async function approveOneByOne(groups: string[]): Promise<ApproveResult[]> {
  const results: ApproveResult[] = [];
  for (const group of groups) {
    try {
      results.push({ group, ok: true, ...(await approvePost(group)) });
    } catch (error) {
      results.push({ group, ok: false, error: decisionError(error) });
    }
  }
  return results;
}

async function approveBatch(groups: string[]): Promise<ApproveResult[]> {
  try {
    const { results } = await post<{ results: ApproveResult[] }>(`${POSTS_ROUTE}/approve-many`, {
      groups,
    });
    return results;
  } catch (error) {
    // A server without this route takes "approve-many" for the id of a post and refuses the body.
    // Nothing was approved then, so each post is sent on its own.
    if (error instanceof ApiError && [400, 404, 405].includes(error.status)) {
      return approveOneByOne(groups);
    }
    return groups.map((group) => ({ group, ok: false, error: decisionError(error) }));
  }
}

/** One result per post. Never two requests at once: late posts are given the next free day. */
export async function approveMany(groups: string[]): Promise<ApproveResult[]> {
  const results: ApproveResult[] = [];
  for (let start = 0; start < groups.length; start += APPROVE_MANY_MAX) {
    results.push(...(await approveBatch(groups.slice(start, start + APPROVE_MANY_MAX))));
  }
  return results;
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
