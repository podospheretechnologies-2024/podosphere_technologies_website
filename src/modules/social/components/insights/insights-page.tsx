'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { EmptyState } from '@/shared/components/ui/empty-state';
import { Input } from '@/shared/components/ui/input';
import { cn } from '@/shared/lib/cn';
import { dayRangeLabel } from '@/shared/lib/day-label';
import { useClientScope } from '../../hooks/use-client-scope';
import { useInsights } from '../../hooks/use-insights';
import type { InsightsPreset } from '../../types/insights';
import { Empty, ErrorLine } from '../growth/growth-ui';
import { AllClientsView } from './all-clients-view';
import { ClientInsightsView } from './client-insights-view';

const PRESETS: { id: InsightsPreset; label: string }[] = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'month', label: 'This month' },
  { id: 'custom', label: 'Custom' },
];

export function InsightsPage() {
  const { selectedClientId } = useClientScope();
  const [preset, setPreset] = useState<InsightsPreset>('7d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [applied, setApplied] = useState<{ from: string; to: string } | null>(null);
  const { data, error, isLoading, mutate } = useInsights({ preset, ...(applied ?? {}) });

  const client = data?.mode === 'client' ? data.clients[0] : undefined;

  return (
    <div className="space-y-4">
      <div className="border-border bg-surface flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Date range">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={preset === p.id}
              onClick={() => setPreset(p.id)}
              className={cn(
                'rounded-full px-3 py-1 text-sm',
                preset === p.id
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-surface-muted'
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-8 w-40"
              aria-label="From date"
            />
            <span className="text-muted-foreground text-sm">to</span>
            <Input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-8 w-40"
              aria-label="To date"
            />
            <Button size="sm" disabled={!from || !to} onClick={() => setApplied({ from, to })}>
              Apply
            </Button>
          </div>
        )}
        {data && (
          <span className="text-muted-foreground text-sm">
            {dayRangeLabel(data.range.from, data.range.to)}
          </span>
        )}
      </div>

      {error && (
        <div className="flex flex-wrap items-center gap-3">
          <ErrorLine error={error.message} />
          <Button size="sm" variant="secondary" onClick={() => void mutate()}>
            Try again
          </Button>
        </div>
      )}
      {isLoading && !data && <Empty>Loading insights…</Empty>}

      {data && data.clients.length === 0 && (
        <EmptyState
          title={
            selectedClientId === 'unassigned'
              ? 'These channels have no client yet'
              : 'No clients yet'
          }
          description={
            selectedClientId === 'unassigned'
              ? 'Insights are shown per client. Give the channels to a client on the Clients page first.'
              : 'Add a client on the Clients page to see its numbers here.'
          }
        />
      )}
      {client && data && <ClientInsightsView key={client.id} client={client} range={data.range} />}
      {data && data.mode === 'all' && data.clients.length > 0 && (
        <AllClientsView clients={data.clients} />
      )}
    </div>
  );
}
