'use client';

import { Button } from '@/shared/components/ui/button';
import { formatAiCost } from '../../config/ai-media';

/** A paid run: the button carries its highest price, and says why it cannot be pressed. */
export function RunButton({
  label,
  costUsd,
  leftUsd,
  canMake,
  ready,
  busy,
  error,
  onClick,
}: {
  label: string;
  costUsd: number;
  leftUsd: number;
  canMake: boolean;
  ready: boolean;
  busy: boolean;
  error: string | null;
  onClick: () => void;
}) {
  const overLimit = costUsd > leftUsd;
  return (
    <div className="space-y-2">
      <Button
        variant="ai"
        onClick={onClick}
        disabled={busy || !ready || !canMake || overLimit}
        className="h-auto min-h-10 py-2"
      >
        {busy ? 'Starting…' : ready ? `${label} for up to ${formatAiCost(costUsd)}` : label}
      </Button>
      {canMake && ready && overLimit && (
        <p className="text-warning text-xs">
          {leftUsd > 0
            ? `Only ${formatAiCost(leftUsd)} is left in this month’s limit.`
            : 'Nothing is left in this month’s limit.'}
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
