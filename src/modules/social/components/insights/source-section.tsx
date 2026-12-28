'use client';

import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import type { InsightSource, InsightSourceKey, SourceState } from '../../types/insights';
import { SOURCE_DETAILS, sourceFix, sourceLabel } from '../../lib/insights';
import { Panel, Pill } from '../growth/growth-ui';
import { SourceLinkButton } from './source-link-button';

const STATE_PILL: Record<SourceState, { tone: string; label: string }> = {
  ok: { tone: 'good', label: 'Connected' },
  no_data: { tone: 'muted', label: 'No numbers yet' },
  not_connected: { tone: 'warn', label: 'Not connected' },
  error: { tone: 'bad', label: 'Needs fixing' },
  hidden: { tone: 'muted', label: 'Hidden' },
};

export function StatePill({ source, sourceKey }: { source: InsightSource; sourceKey: InsightSourceKey }) {
  const pill = STATE_PILL[source.state];
  // Blogs live in this app, there is nothing to connect.
  const label =
    sourceKey === 'blogs' ? (source.state === 'ok' ? 'Active' : 'No blogs yet') : pill.label;
  return <Pill tone={pill.tone}>{label}</Pill>;
}

export function syncedText(iso: string | null): string | null {
  if (!iso) return null;
  return `Last synced ${new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })}`;
}

/** Says that the total does not cover the whole range, because nothing was saved before this day. */
export function savedFromText(day: string): string {
  const date = new Date(`${day}T00:00:00`);
  return `Saved from ${date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

export interface StatItem {
  label: string;
  value: string;
  note?: string | null;
}

export function StatGrid({ items }: { items: StatItem[] }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
      {items.map((item) => (
        <div key={item.label} className="bg-surface-muted/60 min-w-0 rounded-lg px-3 py-2">
          <dt className="text-muted-foreground text-xs">{item.label}</dt>
          <dd className="truncate text-lg font-semibold tabular-nums">{item.value}</dd>
          {item.note ? <dd className="text-muted-foreground truncate text-xs">{item.note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/** The less used numbers, closed until someone wants them. */
export function MoreNumbers({ items }: { items: StatItem[] }) {
  if (items.length === 0) return null;
  return (
    <details className="group">
      <summary className="text-muted-foreground hover:text-foreground w-fit cursor-pointer text-xs font-medium">
        More numbers ({items.length})
      </summary>
      <div className="mt-2 space-y-2">
        <StatGrid items={items} />
        <p className="text-muted-foreground text-xs">
          Daily numbers added up, from the first day each one was saved.
        </p>
      </div>
    </details>
  );
}

/** Reason line plus the one button that fixes it. */
export function EmptySource({
  source,
  sourceKey,
  clientId,
}: {
  source: InsightSource;
  sourceKey: InsightSourceKey;
  clientId: string;
}) {
  const canFix = source.state === 'not_connected' || source.state === 'error' || sourceKey === 'blogs';
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className={cn('min-w-0 text-sm break-words', source.state === 'error' ? 'text-danger' : 'text-muted-foreground')}>
        {source.reason}
      </p>
      {canFix && source.state !== 'hidden' && (
        <SourceLinkButton
          link={sourceFix(sourceKey, source.state)}
          clientId={clientId}
          variant={source.state === 'not_connected' ? 'primary' : 'secondary'}
        />
      )}
    </div>
  );
}

/** One source of the selected client: status, the numbers that are saved, and what to do next. */
export function SourceSection({
  sourceKey,
  source,
  clientId,
  children,
}: {
  sourceKey: InsightSourceKey;
  source: InsightSource;
  clientId: string;
  /** The numbers. Shown when connected, also next to an error if older numbers are saved. */
  children: ReactNode;
}) {
  const connected = source.state === 'ok' || source.state === 'no_data' || source.state === 'error';
  const synced = syncedText(source.lastSyncedAt);
  const showEmpty = source.state !== 'ok';
  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {sourceLabel(sourceKey)}
          <StatePill source={source} sourceKey={sourceKey} />
          {synced && <span className="text-muted-foreground text-xs font-normal">{synced}</span>}
          {source.savedFrom && <span className="text-xs font-normal">{savedFromText(source.savedFrom)}</span>}
        </span>
      }
      action={
        connected && !(sourceKey === 'blogs' && source.state === 'no_data') ? (
          <SourceLinkButton link={SOURCE_DETAILS[sourceKey]} clientId={clientId} />
        ) : null
      }
    >
      {showEmpty && <EmptySource source={source} sourceKey={sourceKey} clientId={clientId} />}
      {connected && children}
    </Panel>
  );
}
