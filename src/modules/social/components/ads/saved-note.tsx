'use client';

import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { updatedAgo } from '../../lib/saved-info';
import type { SavedInfo } from '../../types/ads';

const exactTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

/** How old the numbers of this page are, a Refresh button, and one plain line when there is news. */
export function SavedNote({
  readAt,
  refreshing,
  notice,
  error = null,
  onRefresh,
  isRefreshing = false,
  className,
}: SavedInfo & {
  /** Why the last Refresh did not work. The numbers on the page are the old ones then. */
  error?: string | null;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  className?: string;
}) {
  // "2 min ago" gets older while the page is open.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((count) => count + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const busy = refreshing || isRefreshing;
  const line = error ? `Could not read new numbers. ${error}` : notice;
  const exact = readAt && exactTime.format(new Date(readAt));
  return (
    <div
      className={cn(
        'text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs',
        className
      )}
    >
      {exact ? (
        <time dateTime={readAt} title={exact}>
          Updated {updatedAgo(readAt)}
          <span className="sr-only"> ({exact})</span>
        </time>
      ) : (
        <span>Not read yet</span>
      )}
      {onRefresh && (
        <Button
          size="sm"
          variant="secondary"
          className="gap-1.5 text-xs"
          aria-disabled={busy}
          onClick={() => {
            if (!busy) onRefresh();
          }}
        >
          <RefreshCw
            aria-hidden
            className={cn('size-3.5', busy && 'animate-spin motion-reduce:animate-none')}
          />
          {busy ? 'Reading…' : 'Refresh'}
        </Button>
      )}
      {/* Always there, so that a screen reader hears it when it changes. */}
      <p
        role="status"
        className={cn(
          'basis-full break-words',
          error && 'text-danger',
          !line && !busy && 'sr-only'
        )}
      >
        {[busy && 'New numbers are being read.', line].filter(Boolean).join(' ')}
      </p>
    </div>
  );
}
