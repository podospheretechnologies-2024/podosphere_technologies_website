'use client';

import { useCanViewAds } from '../../hooks/use-client-rights';
import { useAdNotices } from '../../hooks/use-meta-events';
import { formatDateTime } from '../../lib/inbox.client';

/** Notices from Meta's webhooks. Shows nothing until there is one. */
export function AdsAccountEvents() {
  const { data } = useAdNotices(useCanViewAds());
  if (!data || data.length === 0) return null;

  return (
    <section className="border-border bg-surface mt-6 rounded-xl border p-5 shadow-sm">
      <h2 className="text-base font-semibold">Notices from Meta</h2>
      <p className="text-muted-foreground mt-1 text-xs">
        What Meta told us about these ad accounts in the last 90 days, newest first.
      </p>
      <ul className="divide-border mt-3 max-h-96 divide-y overflow-y-auto">
        {data.map((notice) => (
          <li key={notice.id} className="py-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <p className="min-w-0 font-medium break-words">
                {notice.label}
                {notice.subject && (
                  <span className="text-muted-foreground font-normal"> · {notice.subject}</span>
                )}
              </p>
              <time dateTime={notice.at} className="text-muted-foreground text-xs">
                {formatDateTime(notice.at)}
              </time>
            </div>
            {notice.message && <p className="mt-0.5 break-words">{notice.message}</p>}
            <p className="text-muted-foreground mt-0.5 text-xs">{notice.accountName}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
