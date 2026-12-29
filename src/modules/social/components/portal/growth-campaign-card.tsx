'use client';

import { useState } from 'react';
import type { PortalGrowthCampaignItem } from '@/modules/social/server/portal/portal-growth-campaigns.service';

const STATUS_LABEL: Record<string, string> = {
  pending: 'Needs you',
  approved: 'Approved',
  rejected: 'Rejected',
  live: 'Running',
};

/** One proposed ad with all the client decides on. */
export function GrowthCampaignCard({
  item,
  canAct,
  busy,
  onDecide,
}: {
  item: PortalGrowthCampaignItem;
  canAct: boolean;
  busy: boolean;
  onDecide: (status: 'approved' | 'rejected', reason?: string) => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const facts = [
    ['Budget', item.budgetNote],
    ['Who sees it', item.audience],
    ['Type of ad', item.format],
    ['Product', item.product],
    ['Button', item.cta],
    ['Opens', item.landingPage],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]));

  return (
    <li className="border-border bg-surface rounded-xl border p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-foreground font-medium">{item.adName}</p>
          <p className="text-muted-foreground text-xs">
            {item.campaignName} → {item.adsetName}
          </p>
        </div>
        <span className="bg-surface-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs">
          {STATUS_LABEL[item.status] ?? item.status}
        </span>
      </div>

      {facts.length > 0 ? (
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-foreground break-words">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {item.hook ? (
        <p className="text-muted-foreground mt-3 text-sm">First line: {item.hook}</p>
      ) : null}
      {item.headline ? <p className="text-foreground mt-2 text-sm">{item.headline}</p> : null}
      {item.primaryText ? (
        <p className="text-muted-foreground mt-1 text-sm whitespace-pre-wrap">{item.primaryText}</p>
      ) : null}
      {item.status === 'rejected' && item.feedback ? (
        <p className="text-foreground mt-2 text-sm">Reason: {item.feedback}</p>
      ) : null}

      {canAct && item.status === 'pending' ? (
        <div className="mt-3 space-y-2">
          {rejecting ? (
            <label className="text-foreground block text-sm">
              What should be different?
              <textarea
                className="border-border mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                rows={2}
                maxLength={2000}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          ) : null}
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            {rejecting ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDecide('rejected', reason.trim() || undefined)}
                  className="bg-foreground text-background min-h-11 w-full rounded-lg px-3 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50 sm:w-auto"
                >
                  Reject this ad
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setRejecting(false)}
                  className="border-border text-foreground hover:bg-surface-muted min-h-11 w-full rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50 sm:w-auto"
                >
                  Back
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDecide('approved')}
                  className="bg-foreground text-background min-h-11 w-full rounded-lg px-3 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50 sm:w-auto"
                >
                  Approve
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setRejecting(true)}
                  className="border-border text-foreground hover:bg-surface-muted min-h-11 w-full rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50 sm:w-auto"
                >
                  Reject
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}
    </li>
  );
}
