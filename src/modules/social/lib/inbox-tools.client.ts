import { apiFetch } from '@/shared/lib/fetcher';
import type { InboxBulkInput, InboxBulkResult } from '../types/inbox-tools';
import { INBOX_API_ROUTE, sendJson } from './inbox.client';

export const SAVED_REPLIES_API_ROUTE = '/api/social/saved-replies';

/** The most chats the server changes in one call. */
const BULK_MAX = 100;

export interface OwnedSavedReply {
  id: string;
  title: string;
  body: string;
  /** Whose reply it is; null = for all clients. */
  customerId: string | null;
}

export interface SaveSavedReplyInput {
  title: string;
  body: string;
}

/**
 * Names the client the screen shows ('all' = none picked), because another browser tab may have
 * switched the client since.
 */
const forScope = (scopeKey: string) => ({ 'x-podo-client': scopeKey === 'all' ? '' : scopeKey });

export function loadForScope<T>([url, scopeKey]: [string, string]): Promise<T> {
  return apiFetch(url, { headers: forScope(scopeKey) });
}

export function saveSavedReply(
  scopeKey: string,
  input: SaveSavedReplyInput,
  id?: string
): Promise<OwnedSavedReply> {
  return apiFetch(id ? `${SAVED_REPLIES_API_ROUTE}/${id}` : SAVED_REPLIES_API_ROUTE, {
    method: id ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json', ...forScope(scopeKey) },
    body: JSON.stringify(input),
  });
}

export function deleteSavedReply(scopeKey: string, id: string): Promise<void> {
  return apiFetch(`${SAVED_REPLIES_API_ROUTE}/${id}`, {
    method: 'DELETE',
    headers: forScope(scopeKey),
  });
}

/** A reply for everyone is only changed while all clients are shown; so says the server too. */
export function canEditSavedReply(scopeKey: string, customerId: string | null): boolean {
  return scopeKey === 'all' || scopeKey === (customerId ?? 'unassigned');
}

/** What fits a chat: another client's answers would say the wrong things in it. */
export function savedRepliesFor(
  replies: OwnedSavedReply[],
  clientId: string | null
): OwnedSavedReply[] {
  return replies.filter(({ customerId }) => customerId === null || customerId === clientId);
}

/** `onChanged` gets each part once it is done, because a later part can still fail. */
export async function bulkUpdateInbox(
  ids: string[],
  input: Omit<InboxBulkInput, 'ids'>,
  onChanged: (ids: string[]) => void
): Promise<InboxBulkResult> {
  const total: InboxBulkResult = { updated: 0, skipped: 0 };
  for (let from = 0; from < ids.length; from += BULK_MAX) {
    const part = ids.slice(from, from + BULK_MAX);
    const { updated, skipped } = await sendJson<InboxBulkResult>(
      `${INBOX_API_ROUTE}/bulk`,
      'POST',
      { ...input, ids: part }
    );
    total.updated += updated;
    total.skipped += skipped;
    onChanged(part);
  }
  return total;
}

/** "25 min", "3 h 10 min" or "2 days 5 h". */
export function minutesText(minutes: number): string {
  if (minutes < 1) return 'under 1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} days ${hours % 24} h` : `${days} days`;
}
