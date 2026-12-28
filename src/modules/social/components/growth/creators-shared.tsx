'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button';
import { ApiError } from '@/shared/lib/fetcher';
import { DELIVERABLE_KINDS, stageLabel, type DeliverableKind } from '../../config/creators';
import {
  changesOf,
  conflictsOf,
  withEdit,
  type Edits,
  type FormValues,
} from '../../lib/creator-edits';
import { formatMoneyParts } from '../../lib/money-parts';
import type { CreatorCollab, CreatorPerson, WaitingItem } from '../../types/creators';
import type { SalesSum } from '../../types/post-sales';
import { count, errorText } from './growth-api';

/** Small pieces that the list and the drawer of the Creators tab share. */

export type DrawerTab = 'details' | 'agreement' | 'deliverables' | 'code' | 'sales' | 'messages';

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${count(n)} ${n === 1 ? one : many}`;

/** "4 Jan 2027" for YYYY-MM-DD or an ISO time. */
export const dayText = (value: string) =>
  new Date(value.length === 10 ? `${value}T12:00:00Z` : value).toLocaleDateString('en-IN', {
    ...{ day: 'numeric', month: 'short', year: 'numeric' },
    ...(value.length === 10 ? { timeZone: 'UTC' } : {}),
  });

export const salesText = (sum: SalesSum) => (sum.orders ? formatMoneyParts(sum.sales) : '–');

export function handlesOf({ instagram, youtube, otherHandle }: CreatorPerson): string {
  return [instagram && `@${instagram}`, youtube && `YouTube: ${youtube}`, otherHandle]
    .filter(Boolean)
    .join(' · ');
}

export const KIND_PLURAL: Record<DeliverableKind, string> = {
  reel: 'reels',
  post: 'posts',
  story: 'stories',
  video: 'videos',
  other: 'other items',
};

/** "1 reel, 2 stories" */
export function deliverablesText(deliverables: CreatorCollab['deliverables']): string {
  return DELIVERABLE_KINDS.flatMap(({ id, label }) => {
    const n = deliverables.filter((row) => row.kind === id).length;
    const one = id === 'other' ? 'other item' : label.toLowerCase();
    return n ? [plural(n, one, KIND_PLURAL[id])] : [];
  }).join(', ');
}

const days = (n: number | null) => plural(n ?? 0, 'day');

export function waitingText({ kind, days: since, count: n }: WaitingItem): string {
  switch (kind) {
    case 'product_not_sent':
      return `${stageLabel('agreed')} ${days(since)} ago, product not sent`;
    case 'nothing_received':
      return `${stageLabel('product_sent')} ${days(since)} ago, nothing received`;
    case 'past_due':
      return n === 1
        ? `Content was due ${days(since)} ago`
        : `${n} deliverables are late, the oldest by ${days(since)}`;
    case 'not_posted':
      return n === 1
        ? `Received ${days(since)} ago, not posted`
        : `${n} received, not posted for up to ${days(since)}`;
    case 'label_missing':
      return n === 1 ? 'Ad label missing on a post' : `Ad label missing on ${n} posts`;
  }
}

export const waitingTab = ({ kind }: WaitingItem): DrawerTab =>
  kind === 'product_not_sent' ? 'agreement' : 'deliverables';

export function Notice({ children }: { children: ReactNode }) {
  return <p className="bg-surface-muted rounded-lg px-3 py-2 text-sm">{children}</p>;
}

/**
 * A form over saved values. Only what was typed is kept, so new data from the server never wipes it,
 * and `report` tells the drawer while something is not saved.
 */
export function useEdits<T extends FormValues>(saved: T, report: (isUnsaved: boolean) => void) {
  const [edits, setEdits] = useState<Edits<T>>({});
  const changes = changesOf(edits, saved);
  const isChanged = Object.keys(changes).length > 0;
  useEffect(() => {
    report(isChanged);
    return () => report(false);
    // `report` is made anew on every render of the drawer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isChanged]);
  return {
    form: { ...saved, ...changes },
    /** The fields to send. */
    changes,
    isChanged,
    /** Typed over here, and changed by somebody else in the meantime. */
    conflicts: conflictsOf(edits, saved),
    set: <K extends keyof T>(key: K, value: T[K]) =>
      setEdits((now) => withEdit(now, saved, key, value)),
    clear: () => setEdits({}),
    /** Drops what was typed in these fields and takes what is saved. */
    takeSaved: (keys: readonly (keyof T)[]) =>
      setEdits(
        (now) =>
          Object.fromEntries(Object.entries(now).filter(([key]) => !keys.includes(key))) as Edits<T>
      ),
  };
}

/** Somebody else changed the fields that are being typed in. Nothing is lost without a choice. */
export function ConflictNote({
  items,
  onTakeSaved,
}: {
  items: { label: string; value: string }[];
  onTakeSaved: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <div role="alert" className="bg-warning/10 flex flex-col gap-2 rounded-lg px-3 py-2 text-sm">
      <p>This was changed in the meantime and is now:</p>
      <ul className="flex flex-col gap-1">
        {items.map(({ label, value }) => (
          <li key={label} className="max-h-32 overflow-y-auto break-words whitespace-pre-wrap">
            {label}: <b>{value || 'empty'}</b>
          </li>
        ))}
      </ul>
      <p className="flex flex-wrap items-center gap-2">
        Save replaces it with what you typed.
        <Button size="sm" variant="secondary" className="h-7" onClick={onTakeSaved}>
          Keep it, drop mine
        </Button>
      </p>
    </div>
  );
}

/** Runs one change at a time and shows what went wrong. False when it failed. */
export function useAction(onChanged: () => Promise<unknown>) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(work: () => Promise<unknown>): Promise<boolean> {
    setIsBusy(true);
    setError(null);
    try {
      await work();
      await onChanged();
      return true;
    } catch (e) {
      setError(errorText(e));
      // Somebody else was faster: show what they saved.
      if (e instanceof ApiError && e.status === 409) await onChanged().catch(() => undefined);
      return false;
    } finally {
      setIsBusy(false);
    }
  }
  return { isBusy, error, run };
}

/** "" → null, so an empty field is cleared; text that is no number is refused by the server. */
export const numberOrNull = (value: string) => (value.trim() === '' ? null : Number(value));
export const textOf = (value: number | null) => (value === null ? '' : String(value));
