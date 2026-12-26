import useSWR from 'swr';
import { fetcher } from '@/shared/lib/fetcher';
import { INBOX_API_ROUTE } from '../lib/inbox.client';
import { SAVED_REPLIES_API_ROUTE, type OwnedSavedReply } from '../lib/inbox-tools.client';
import type { InboxReport } from '../types/inbox-tools';
import { useClientScopeKey } from './use-client-scope';

/** Same cache key as `useSavedReplies`, so the composer's menu follows every change. */
export function useOwnedSavedReplies() {
  const scopeKey = useClientScopeKey();
  return useSWR<OwnedSavedReply[], Error>([SAVED_REPLIES_API_ROUTE, scopeKey], ([url]: [string]) =>
    fetcher(url)
  );
}

export function useInboxReport(days: InboxReport['days']) {
  const scopeKey = useClientScopeKey();
  return useSWR<InboxReport, Error>(
    [`${INBOX_API_ROUTE}/report?days=${days}`, scopeKey],
    ([url]: [string]) => fetcher(url)
  );
}
