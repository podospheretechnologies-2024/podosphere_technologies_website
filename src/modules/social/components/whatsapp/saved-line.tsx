'use client';

import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { ago } from '../../lib/ago';
import type { SavedInfo } from '../../types/ads';

/** How old the saved answer of WhatsApp is, and a button that asks again. */
export function SavedLine({
  saved,
  onRefresh,
}: {
  saved: SavedInfo | null | undefined;
  onRefresh: () => Promise<unknown>;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!saved) return null;
  const age = saved.readAt ? `Updated ${ago(saved.readAt)}` : null;
  const again = saved.refreshing ? 'WhatsApp is being asked again' : null;

  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      await onRefresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not refresh');
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span role="status">
        {refreshing ? 'Asking WhatsApp…' : [age, again].filter(Boolean).join('. ')}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={refreshing}
        onClick={() => void refresh()}
      >
        <RefreshCw className="size-3.5" />
        Refresh
      </Button>
      {(error ?? saved.notice) && (
        <span
          role={saved.tokenDead ? 'alert' : undefined}
          className={cn('basis-full', saved.tokenDead && 'text-danger text-sm')}
        >
          {error ?? saved.notice}
        </span>
      )}
    </div>
  );
}
