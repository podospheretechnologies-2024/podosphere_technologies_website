'use client';

import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { refreshMetaWebhooks, webhookRefreshText } from '../../lib/meta-webhooks.client';

const CONFIRM =
  'This asks Meta again to send us messages, comments, leads, mentions, reviews and ad notices for the Facebook Pages and ad accounts on this screen. Nothing is posted, and nobody is messaged. Continue?';

/** For workspace owners and admins; the API checks it again. */
export function MetaWebhooksButton() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; bad: boolean } | null>(null);

  async function refresh() {
    if (!window.confirm(CONFIRM)) return;
    setBusy(true);
    setResult(null);
    try {
      const answer = await refreshMetaWebhooks();
      setResult({ text: webhookRefreshText(answer), bad: !answer.ok });
    } catch (error) {
      setResult({
        text: error instanceof Error ? error.message : 'Could not refresh the webhooks',
        bad: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void refresh()}>
        <RefreshCw className={cn('size-4', busy && 'animate-spin')} />
        {busy ? 'Refreshing…' : 'Refresh Meta webhooks'}
      </Button>
      {result && (
        <p
          role="status"
          className={cn(
            'text-sm break-words whitespace-pre-line',
            result.bad ? 'text-danger' : 'text-muted-foreground'
          )}
        >
          {result.text}
        </p>
      )}
    </div>
  );
}
