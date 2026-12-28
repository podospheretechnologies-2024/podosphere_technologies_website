'use client';

import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import {
  AUDIO_REMINDER,
  TREND_KINDS,
  TREND_REGIONS,
  trendAgeLabel,
  type TrendRegion,
} from '../../config/trends';
import { trendDateLabel } from '../../lib/trends.client';
import type { TrendItem } from '../../types/trend';
import { Pill } from '../growth/growth-ui';

const SHOWN_AT_FIRST = 8;

export function regionLabel(region: TrendRegion): string {
  const label = TREND_REGIONS.find((item) => item.value === region)?.label;
  return region === 'UNKNOWN' ? 'Region not known' : (label ?? region);
}

interface TrendListProps {
  /** Left out inside a box that has its own heading. */
  title?: string;
  items: readonly TrendItem[];
  canDraft: boolean;
  onWrite: (item: TrendItem) => void;
  onDismiss: (item: TrendItem) => void;
}

export function TrendList({ title, items, ...actions }: TrendListProps) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? items : items.slice(0, SHOWN_AT_FIRST);
  const list = (
    <>
      <ul className="divide-border divide-y">
        {shown.map((item) => (
          <TrendRow key={item.id} item={item} {...actions} />
        ))}
      </ul>
      {items.length > shown.length && (
        <div className="border-border border-t px-4 py-2">
          <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
            Show all {items.length}
          </Button>
        </div>
      )}
    </>
  );
  if (!title) return list;
  return (
    <section className="border-border bg-surface rounded-xl border">
      <h2 className="border-border border-b px-4 py-3 text-base font-semibold">{title}</h2>
      {list}
    </section>
  );
}

function TrendRow({
  item,
  canDraft,
  onWrite,
  onDismiss,
}: { item: TrendItem } & Pick<TrendListProps, 'canDraft' | 'onWrite' | 'onDismiss'>) {
  const kind = TREND_KINDS.find((option) => option.value === item.kind)?.label;
  const date = trendDateLabel(item.date);
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1 space-y-1.5">
        <a
          href={item.link}
          target="_blank"
          rel="noopener noreferrer"
          className="block text-sm font-medium break-words hover:underline"
        >
          {item.title}
          <ExternalLink aria-hidden className="text-muted-foreground ml-1 inline size-3.5" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        <div className="flex flex-wrap items-center gap-1.5">
          <Pill tone="info">{kind}</Pill>
          <Pill>{regionLabel(item.region)}</Pill>
          {item.isFading && <Pill tone="warn">May be over</Pill>}
          {item.isSensitive && <Pill tone="bad">Sensitive news</Pill>}
        </div>
        <p className="text-muted-foreground text-xs break-words">
          {item.sourceName} ·{' '}
          {item.dateKnown
            ? `${date} · ${trendAgeLabel(item.ageDays)}`
            : `no date given, first read ${date}`}
        </p>
        {item.detail && <p className="text-sm">{item.detail}</p>}
        {item.fitReason && <p className="text-sm">Why it may fit: {item.fitReason}</p>}
        {item.excerpt && (
          <p className="text-muted-foreground line-clamp-2 text-sm break-words">{item.excerpt}</p>
        )}
        {item.kind === 'AUDIO' && <p className="text-warning text-xs">{AUDIO_REMINDER}</p>}
      </div>
      {canDraft && (
        <div className="flex shrink-0 gap-1">
          <Button size="sm" variant="secondary" onClick={() => onWrite(item)}>
            Write a post
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onDismiss(item)}>
            Not for us
          </Button>
        </div>
      )}
    </li>
  );
}
