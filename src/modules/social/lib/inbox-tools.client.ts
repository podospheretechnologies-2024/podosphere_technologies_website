import { apiFetch } from '@/shared/lib/fetcher';
import type { InboxBulkInput, InboxBulkResult } from '../types/inbox-tools';
import { INBOX_API_ROUTE, type SavedReply } from './inbox.client';

export const SAVED_REPLIES_API_ROUTE = '/api/social/saved-replies';

/** A saved reply with its owner; null = for all clients. */
export interface OwnedSavedReply extends SavedReply {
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

export function bulkUpdateInbox(input: InboxBulkInput): Promise<InboxBulkResult> {
  return apiFetch(`${INBOX_API_ROUTE}/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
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
