'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import { CREATOR_STAGES, dealLabel, stageLabel, type CreatorStage } from '../../config/creators';
import type { CreatorCollab, WaitingItem } from '../../types/creators';
import {
  dayText,
  deliverablesText,
  handlesOf,
  plural,
  salesText,
  waitingTab,
  waitingText,
  type DrawerTab,
} from './creators-shared';
import { count } from './growth-api';
import { Empty, Panel, Pill, selectClass } from './growth-ui';

type OnOpen = (id: string, tab?: DrawerTab) => void;

const SHOWN_WAITING = 6;

/** What somebody has to chase, the longest wait first. */
export function WaitingCard({ collabs, onOpen }: { collabs: CreatorCollab[]; onOpen: OnOpen }) {
  const [showAll, setShowAll] = useState(false);
  const rows: { collab: CreatorCollab; item: WaitingItem }[] = collabs
    .flatMap((collab) => collab.waiting.map((item) => ({ collab, item })))
    .sort((a, b) => (b.item.days ?? 0) - (a.item.days ?? 0));
  return (
    <Panel title={rows.length ? `Waiting (${rows.length})` : 'Waiting'}>
      {rows.length === 0 && <Empty>Nothing is waiting. Late or missing things show up here.</Empty>}
      {rows.length > 0 && (
        <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {(showAll ? rows : rows.slice(0, SHOWN_WAITING)).map(({ collab, item }) => (
            <li key={`${collab.id} ${item.kind}`}>
              <button
                type="button"
                onClick={() => onOpen(collab.id, waitingTab(item))}
                className="border-border hover:bg-surface-muted flex w-full min-w-0 flex-col rounded-lg border px-3 py-2 text-left text-sm"
              >
                <span className="text-warning font-semibold">{waitingText(item)}</span>
                <span className="w-full truncate">
                  {collab.creator.name}
                  <span className="text-muted-foreground"> · {collab.title}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows.length > SHOWN_WAITING && (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? 'Show fewer' : `Show all ${rows.length}`}
        </Button>
      )}
    </Panel>
  );
}

/** What is still to come, or how far it got. */
function progressText({ deliverables, waiting }: CreatorCollab): string {
  const late = waiting.find((item) => item.kind === 'past_due');
  if (late) return waitingText(late);
  if (deliverables.length === 0) return 'No deliverables listed';
  const next = deliverables
    .flatMap((row) => (row.status === 'due' && row.dueDate ? [row.dueDate] : []))
    .sort()[0];
  if (next) return `Next due ${dayText(next)}`;
  const posted = deliverables.filter((row) => row.status === 'posted').length;
  return `${posted} of ${deliverables.length} posted`;
}

function SalesCell({ sales, hasSource }: { sales: CreatorCollab['sales']; hasSource: boolean }) {
  const { sure, likely, total, earlier } = sales;
  if (!hasSource && !total.orders && !earlier.orders) {
    return <span className="text-muted-foreground text-xs">No code or link yet</span>;
  }
  const parts = [
    sure.orders > 0 && `Sure ${sure.orders}`,
    likely.orders > 0 && `Likely ${likely.orders}`,
  ].filter(Boolean);
  return (
    <>
      <span className="font-semibold tabular-nums">
        {plural(total.orders, 'order')}
        {total.orders > 0 && ` · ${salesText(total)}`}
      </span>
      {parts.length > 0 && (
        <span className="text-muted-foreground block text-xs">{parts.join(' · ')}</span>
      )}
      {earlier.orders > 0 && (
        <span className="text-muted-foreground block text-xs">
          Earlier click {count(earlier.orders)} (not in total)
        </span>
      )}
    </>
  );
}

function CollabRow({
  collab,
  canEdit,
  isBusy,
  onOpen,
  onMove,
}: {
  collab: CreatorCollab;
  canEdit: boolean;
  isBusy: boolean;
  onOpen: OnOpen;
  onMove: (id: string, stage: CreatorStage) => void;
}) {
  const { id, creator, title, dealType, deliverables, codes, link, sales, stage, waiting } = collab;
  const isLabelMissing = deliverables.some(
    (row) => row.status === 'posted' && row.disclosure === 'missing'
  );
  return (
    <li className="border-border grid gap-x-4 gap-y-2 border-t py-3 text-sm first:border-t-0 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1.1fr)_minmax(0,1.1fr)_10rem] lg:items-start">
      <div className="min-w-0">
        <button
          type="button"
          onClick={() => onOpen(id)}
          className="text-primary text-left font-semibold underline-offset-2 hover:underline"
        >
          {creator.name}
        </button>
        <span className="text-muted-foreground block text-xs break-words">
          {[handlesOf(creator), creator.city].filter(Boolean).join(' · ')}
        </span>
        <span className="block break-words">{title}</span>
      </div>
      <div className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Pill>{dealLabel(dealType)}</Pill>
          {deliverablesText(deliverables)}
          {isLabelMissing && <Pill tone="bad">Label missing</Pill>}
        </span>
        <span
          className={cn(
            'mt-1 block text-xs',
            waiting.some((item) => item.kind === 'past_due')
              ? 'text-warning'
              : 'text-muted-foreground'
          )}
        >
          {progressText(collab)}
        </span>
      </div>
      <div className="min-w-0">
        <SalesCell sales={sales} hasSource={codes.length > 0 || link !== null} />
        {codes.length > 0 && (
          <span className="text-muted-foreground block text-xs break-all">
            Code {codes.map((row) => row.code).join(', ')}
          </span>
        )}
      </div>
      {canEdit && (
        <select
          aria-label={`Stage of ${creator.name}, ${title}`}
          className={cn(selectClass, 'w-full max-lg:max-w-60')}
          value={stage}
          disabled={isBusy}
          onChange={(e) => onMove(id, e.target.value as CreatorStage)}
        >
          {CREATOR_STAGES.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </li>
  );
}

/** One stage, to fold in and out. Closed work is folded at first. */
export function StageSection({
  stage,
  collabs,
  isHiddenOnPhone,
  isPicked,
  ...row
}: {
  stage: CreatorStage;
  collabs: CreatorCollab[];
  isHiddenOnPhone: boolean;
  /** Picked in the filter of phones, so it has to be open. */
  isPicked: boolean;
  canEdit: boolean;
  isBusy: boolean;
  onOpen: OnOpen;
  onMove: (id: string, stage: CreatorStage) => void;
}) {
  const [isOpen, setIsOpen] = useState(stage !== 'closed');
  if (collabs.length === 0) return null;
  return (
    <details
      open={isOpen || isPicked}
      onToggle={(e) => setIsOpen(e.currentTarget.open)}
      className={cn(
        'border-border overflow-hidden rounded-lg border',
        isHiddenOnPhone && 'max-lg:hidden'
      )}
    >
      <summary className="bg-surface-muted cursor-pointer px-3 py-2 text-sm font-semibold focus-visible:underline focus-visible:outline-none">
        {stageLabel(stage)}{' '}
        <span className="text-muted-foreground font-normal">{collabs.length}</span>
      </summary>
      <ul className="px-3">
        {collabs.map((collab) => (
          <CollabRow key={collab.id} collab={collab} {...row} />
        ))}
      </ul>
    </details>
  );
}
