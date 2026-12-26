'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { approvedText, approveMany, type ApproveResult } from '../../../lib/portal-content.client';
import type { PortalPostItem } from '../../../types/portal-content';
import { PostRow } from './post-row';

interface ApproveAllProps {
  /** The posts on screen when the client pressed the button. */
  items: PortalPostItem[];
  now: string;
  timeZone: string;
  onChanged: () => void;
  onClose: () => void;
}

/** The list to confirm, then what happened to each post. */
export function ApproveAll({ items, now, timeZone, onChanged, onClose }: ApproveAllProps) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Map<string, ApproveResult> | null>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const picked = items.flatMap(({ group, version }) =>
    group && !skipped.has(group) ? [{ group, version }] : []
  );
  const approved = results ? [...results.values()].filter((result) => result.ok).length : 0;

  useEffect(() => {
    if (results) summaryRef.current?.focus();
  }, [results]);

  async function approve() {
    setBusy(true);
    const answers = await approveMany(picked);
    setResults(new Map(answers.map((result) => [result.group, result])));
    setBusy(false);
    onChanged();
  }

  function toggle(group: string) {
    const next = new Set(skipped);
    if (!next.delete(group)) next.add(group);
    setSkipped(next);
  }

  function resultText(item: PortalPostItem): string {
    const result = item.group ? results?.get(item.group) : undefined;
    if (!result) return 'No answer for this post. Open it in the calendar to check.';
    return result.ok
      ? approvedText(item, result, { now, timeZone })
      : `Not approved. ${result.error ?? 'Please try again.'}`;
  }

  if (results) {
    return (
      <div className="space-y-4">
        <p
          ref={summaryRef}
          tabIndex={-1}
          role="status"
          className="text-sm font-medium outline-none"
        >
          {approved} of {results.size} approved.
        </p>
        <ul className="divide-border divide-y">
          {items
            .filter(({ group }) => group && !skipped.has(group))
            .map((item) => (
              <li key={item.id} className="space-y-1.5 py-3">
                <PostRow item={item} timeZone={timeZone} />
                <p className="text-sm">{resultText(item)}</p>
              </li>
            ))}
        </ul>
        <Button onClick={onClose}>Done</Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ul className="divide-border divide-y">
        {items.map(
          (item) =>
            item.group && (
              <li key={item.id}>
                <label className="flex cursor-pointer items-center gap-3 py-3">
                  <input
                    type="checkbox"
                    checked={!skipped.has(item.group)}
                    disabled={busy}
                    onChange={() => toggle(item.group!)}
                    className="accent-primary size-5 shrink-0"
                  />
                  <PostRow item={item} timeZone={timeZone} />
                </label>
              </li>
            )
        )}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || picked.length === 0} onClick={() => void approve()}>
          {busy
            ? 'Approving…'
            : `Approve ${picked.length} ${picked.length === 1 ? 'post' : 'posts'}`}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
