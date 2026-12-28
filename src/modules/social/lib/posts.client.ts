import dayjs from 'dayjs';
import { mutate } from 'swr';
import { apiFetch } from '@/shared/lib/fetcher';
import { POSTS_API_ROUTE } from '../hooks/use-posts';
import { isLateApproval } from '../server/approvals/late-approval';
import type { PostChannel, PostGroup, SavePostInput, SendManyResponse } from '../types/post';

const DATETIME_LOCAL_FORMAT = 'YYYY-MM-DDTHH:mm';

export function savePost(input: SavePostInput, group?: string): Promise<{ group: string }> {
  return apiFetch<{ group: string }>(group ? `${POSTS_API_ROUTE}/${group}` : POSTS_API_ROUTE, {
    method: group ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

/** The post as it is saved now, with every channel a change or delete applies to. */
export function fetchPostGroup(group: string): Promise<PostGroup> {
  return apiFetch<PostGroup>(`${POSTS_API_ROUTE}/${group}`);
}

/** Asked before a delete, which removes the post from all of these channels. */
export function deletePostQuestion(
  channels: readonly Pick<PostChannel, 'name' | 'providerName'>[]
): string {
  const names = channels.map(({ name, providerName }) => `${name} (${providerName})`);
  return names.length > 1
    ? `Delete this post? It is removed from all ${names.length} channels: ${names.join(', ')}.`
    : `Delete this post for ${names[0]}?`;
}

export function deletePostGroup(group: string): Promise<void> {
  return apiFetch<void>(`${POSTS_API_ROUTE}/${group}`, { method: 'DELETE' });
}

/** Publishes the channels of a post that failed again, now. */
export function retryFailedPosts(group: string): Promise<void> {
  return apiFetch<void>(`${POSTS_API_ROUTE}/${group}/retry`, { method: 'POST' });
}

export type ApprovalAction = 'submit_internal' | 'submit_client' | 'approve' | 'reject';

export function postApprovalAction(
  group: string,
  action: ApprovalAction,
  reason?: string
): Promise<{ approvalStep: string; publishDate?: string; movedTo?: string }> {
  return apiFetch<{ approvalStep: string; publishDate?: string; movedTo?: string }>(
    `${POSTS_API_ROUTE}/${group}/approval`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, reason }),
    }
  );
}

/** Sends several drafts of one client to them. Without `send` it only says which ones can go. */
export function sendPostsToClient(
  customerId: string,
  groups: string[],
  send: boolean
): Promise<SendManyResponse> {
  return apiFetch<SendManyResponse>(`${POSTS_API_ROUTE}/send-to-client`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerId, groups, send }),
  });
}

export function reschedulePost(group: string, date: Date): Promise<void> {
  return apiFetch<void>(`${POSTS_API_ROUTE}/${group}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: date.toISOString() }),
  });
}

/** Refreshes every cached posts request (list, calendar ranges, groups). */
export function revalidatePosts(): Promise<unknown> {
  return mutate((key) => {
    if (typeof key === 'string') return key.startsWith(POSTS_API_ROUTE);
    if (Array.isArray(key) && typeof key[0] === 'string') return key[0].startsWith(POSTS_API_ROUTE);
    return false;
  });
}

/** Shown before the agency approves a draft: who is asked next and when the post goes out. */
export function approveConfirmText(
  post: { publishDate: string; clientApproval: boolean },
  now: Date = new Date()
): string {
  const when = isLateApproval(new Date(post.publishDate), now)
    ? 'Its time has passed, so it goes out at the same time on the next free day.'
    : `It goes out on ${formatPostDate(post.publishDate)}.`;
  return post.clientApproval ? `The client is asked first. After their yes: ${when}` : when;
}

/** Value for an <input type="datetime-local"> in the user's timezone. */
export function toDateTimeLocal(date: string | Date): string {
  return dayjs(date).format(DATETIME_LOCAL_FORMAT);
}

/** Next round hour, a sensible default slot for a new post. */
export function nextPostSlot(): string {
  return toDateTimeLocal(dayjs().add(1, 'hour').startOf('hour').toDate());
}

/** Next wall-clock occurrence of weekday (0=Sun) + hour for datetime-local. */
export function nextSlotDateTimeLocal(weekday: number, hour: number): string {
  const now = dayjs();
  let candidate = now.hour(hour).minute(0).second(0).millisecond(0);
  const delta = (weekday - candidate.day() + 7) % 7;
  candidate = candidate.add(delta, 'day');
  if (!candidate.isAfter(now)) {
    candidate = candidate.add(7, 'day');
  }
  return toDateTimeLocal(candidate.toDate());
}

export function formatPostDate(date: string): string {
  return dayjs(date).format('ddd, D MMM YYYY · HH:mm');
}
