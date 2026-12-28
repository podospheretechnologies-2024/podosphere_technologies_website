import useSWR from 'swr';
import { INBOX_API_ROUTE } from '../lib/inbox.client';
import {
  loadForScope,
  SAVED_REPLIES_API_ROUTE,
  type OwnedSavedReply,
} from '../lib/inbox-tools.client';
import type { InboxReport } from '../types/inbox-tools';
import { useClientScopeKey } from './use-client-scope';

export function useSavedReplies() {
  const scopeKey = useClientScopeKey();
  return useSWR<OwnedSavedReply[], Error>(
    [SAVED_REPLIES_API_ROUTE, scopeKey],
    loadForScope<OwnedSavedReply[]>
  );
}

export function useInboxReport(days: InboxReport['days']) {
  const scopeKey = useClientScopeKey();
  return useSWR<InboxReport, Error>(
    [`${INBOX_API_ROUTE}/report?days=${days}`, scopeKey],
    loadForScope<InboxReport>
  );
}
