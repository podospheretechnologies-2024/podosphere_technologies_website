'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Card } from '@/shared/components/ui/card';
import { inputClass } from '@/shared/components/ui/input';
import { NumberField } from '@/shared/components/ui/number-field';
import { cn } from '@/shared/lib/cn';
import { AI_MEDIA_MAX_LIMIT_USD, formatAiCost } from '../../config/ai-media';
import { setAiMediaLimit } from '../../lib/ai-media.client';
import type { AiMediaOverview } from '../../types/ai-media';

export function LimitCard({
  clientId,
  data,
  onChanged,
}: {
  clientId: string;
  data: AiMediaOverview;
  onChanged: () => void;
}) {
  const [limit, setLimit] = useState(data.limitUsd);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const off = data.limitUsd <= 0;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await setAiMediaLimit(clientId, limit);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the limit');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="text-sm font-semibold">Monthly limit</h2>
        <p className={cn('mt-1 text-sm', off ? 'text-warning' : 'text-muted-foreground')}>
          {off
            ? data.canManage
              ? 'AI voice and video are off for this client. Set a limit to switch them on.'
              : 'AI voice and video are off for this client. Ask an admin to set a monthly limit.'
            : `Used ${formatAiCost(data.spentUsd)} of ${formatAiCost(data.limitUsd)} this month.${
                data.payer === null
                  ? ''
                  : data.payer === 'client'
                    ? ' Google charges this client’s own Gemini key.'
                    : ' Google charges your agency’s Gemini key.'
              }`}
        </p>
        {error && (
          <p role="alert" className="text-danger mt-1 text-sm">
            {error}
          </p>
        )}
      </div>
      {data.canManage && (
        <div className="flex items-end gap-2">
          <label className="text-xs font-medium">
            US dollars a month
            <NumberField
              value={limit}
              onChange={setLimit}
              min={0}
              max={AI_MEDIA_MAX_LIMIT_USD}
              step={1}
              className={cn(inputClass, 'mt-1 w-32')}
            />
          </label>
          <Button
            variant="secondary"
            onClick={() => void save()}
            disabled={busy || limit === data.limitUsd || limit < 0 || limit > AI_MEDIA_MAX_LIMIT_USD}
          >
            {busy ? 'Saving…' : 'Save limit'}
          </Button>
        </div>
      )}
    </Card>
  );
}
