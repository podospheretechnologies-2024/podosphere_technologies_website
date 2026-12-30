'use client';

import { useState } from 'react';
import { cn } from '@/shared/lib/cn';

/**
 * Why there is nothing to show yet, and a button to try again. The page can also try again by itself
 * every few seconds (`retryAfter`). Nothing changes here then: a screen reader would say the whole
 * text again each time, and the keyboard would lose the button.
 */
export function ReadError({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry: () => Promise<unknown>;
  className?: string;
}) {
  // Only after a click, not while the page tries again by itself.
  const [asking, setAsking] = useState(false);
  return (
    <div className={cn('flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1', className)}>
      <p role="alert" className="min-w-0 break-words">
        {message}
      </p>
      <button
        type="button"
        className="underline"
        aria-disabled={asking}
        onClick={() => {
          if (asking) return;
          setAsking(true);
          void onRetry().finally(() => setAsking(false));
        }}
      >
        {asking ? 'Loading…' : 'Try again'}
      </button>
    </div>
  );
}
