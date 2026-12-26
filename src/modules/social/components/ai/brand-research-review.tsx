'use client';

import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { cn } from '@/shared/lib/cn';
import type { BrandKit } from '../../config/brand-kit';
import {
  buildReview,
  hasSegment,
  tickedValues,
  toggleSegment,
  type ReviewRow,
} from '../../lib/brand-research.client';
import type { AudienceSegment, BrandResearch, ResearchConfidence } from '../../types/brand-research';

const CONFIDENCE_LABEL: Record<ResearchConfidence, string> = {
  high: 'Sure',
  medium: 'Likely',
  low: 'Not sure',
};

const HEX = /^#[\da-f]{6}$/i;
const inputClass = 'border-border bg-surface w-full min-w-0 rounded-xl border px-3 text-sm outline-none';

function ObjectiveOptions({
  options,
  value,
  onPick,
}: {
  options: string[];
  value: string;
  onPick: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onPick(option)}
          className={cn(
            'min-h-9 rounded-lg border px-3 py-1.5 text-left text-xs',
            option === value ? 'border-primary bg-primary/10 font-medium' : 'border-border bg-surface'
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

function SegmentOptions({
  segments,
  value,
  onToggle,
}: {
  segments: AudienceSegment[];
  value: string;
  onToggle: (segment: AudienceSegment) => void;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {segments.map((segment, index) => (
        <label
          key={index}
          className="border-border bg-surface flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-xs"
        >
          <input
            type="checkbox"
            className="mt-0.5"
            checked={hasSegment(value, segment)}
            onChange={() => onToggle(segment)}
          />
          <span className="min-w-0 space-y-1 break-words">
            <span className="block text-sm font-medium">{segment.name}</span>
            <span className="block">{segment.who}</span>
            {segment.pain && (
              <span className="text-muted-foreground block">Problem: {segment.pain}</span>
            )}
            {segment.message && (
              <span className="text-muted-foreground block">Message: {segment.message}</span>
            )}
          </span>
        </label>
      ))}
    </div>
  );
}

function ReviewItem({
  row,
  current,
  research,
  onChange,
}: {
  row: ReviewRow;
  current: string;
  research: BrandResearch;
  onChange: (patch: Partial<ReviewRow>) => void;
}) {
  // Choosing or writing something is taking it over; who rewrote a value has also checked it.
  const setValue = (value: string) => onChange({ value, ticked: Boolean(value.trim()) });
  const rewrite = (value: string) => onChange({ value, ticked: Boolean(value.trim()), warning: null });
  return (
    <li className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={row.ticked}
            disabled={!row.value.trim()}
            onChange={() => onChange({ ticked: !row.ticked })}
          />
          {row.label}
        </label>
        <span className="text-muted-foreground text-xs break-all">
          {CONFIDENCE_LABEL[row.confidence]} · {row.source}
        </span>
      </div>
      {row.warning && <p className="text-xs text-amber-700 dark:text-amber-400">{row.warning}</p>}
      {row.field === 'objective' && research.objectives.length > 1 && (
        <ObjectiveOptions options={research.objectives} value={row.value} onPick={setValue} />
      )}
      {row.field === 'target_segments' && (
        <SegmentOptions
          segments={research.segments}
          value={row.value}
          onToggle={(segment) => setValue(toggleSegment(row.value, segment))}
        />
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0">
          <p className="text-muted-foreground mb-1 text-xs">Now</p>
          <p className="text-sm break-words whitespace-pre-wrap">
            {current.trim() || <span className="text-muted-foreground">Empty</span>}
          </p>
        </div>
        <label className="block min-w-0">
          <span className="text-muted-foreground mb-1 flex items-center gap-2 text-xs">
            Suggested
            {HEX.test(row.value) && (
              <span
                aria-hidden
                className="border-border inline-block size-4 rounded border"
                style={{ backgroundColor: row.value }}
              />
            )}
          </span>
          {row.long ? (
            <textarea
              rows={4}
              value={row.value}
              onChange={(event) => rewrite(event.target.value)}
              className={cn(inputClass, 'py-2')}
            />
          ) : (
            <input
              value={row.value}
              onChange={(event) => rewrite(event.target.value)}
              className={cn(inputClass, 'h-10')}
            />
          )}
        </label>
      </div>
    </li>
  );
}

interface Props {
  research: BrandResearch;
  /** What the form holds now, saved or not. */
  kit: BrandKit;
  onUse: (values: Partial<BrandKit>) => void;
  onDiscard: () => void;
}

/** Suggested next to present values. "Use ticked" only fills the form; saving stays a separate step. */
export function BrandResearchReview({ research, kit, onUse, onDiscard }: Props) {
  const [rows, setRows] = useState(() => buildReview(research.suggestions, kit));
  // Rows the AI left empty stay out of the way, but a value a person deletes must not hide its row.
  const [shown] = useState(() => new Set(rows.filter((row) => row.value).map((row) => row.field)));
  const missing = rows.filter((row) => !shown.has(row.field)).map((row) => row.label);
  const values = tickedValues(rows);
  const total = Object.keys(values).length;

  function change(field: ReviewRow['field'], patch: Partial<ReviewRow>) {
    setRows((current) => current.map((row) => (row.field === field ? { ...row, ...patch } : row)));
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1 text-xs">
        <p className="text-sm font-medium">Suggestions for {research.clientName}</p>
        {research.pagesRead.length > 0 && (
          <p className="text-muted-foreground break-words">
            Pages read: {research.pagesRead.join(', ')}
          </p>
        )}
        {research.notes.map((note) => (
          <p key={note} className="break-words text-amber-700 dark:text-amber-400">
            {note}
          </p>
        ))}
        <p className="text-muted-foreground">
          Empty fields are ticked for you. Tick a filled field only if you want to replace it.
        </p>
      </div>

      <ul className="border-border divide-border divide-y rounded-xl border">
        {rows
          .filter((row) => shown.has(row.field))
          .map((row) => (
            <ReviewItem
              key={row.field}
              row={row}
              current={kit[row.field]}
              research={research}
              onChange={(patch) => change(row.field, patch)}
            />
          ))}
      </ul>
      {missing.length > 0 && (
        <p className="text-muted-foreground text-xs">Nothing found for: {missing.join(', ')}.</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => onUse(values)} disabled={total === 0}>
          Use ticked ({total})
        </Button>
        <Button variant="secondary" onClick={onDiscard}>
          Discard
        </Button>
        <p className="text-muted-foreground text-xs">This fills the form below. Nothing is saved yet.</p>
      </div>
    </div>
  );
}
