'use client';

import { CircleCheck, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { formatDayTime } from '../../../lib/portal-calendar';
import type { PortalPostItem } from '../../../types/portal-content';
import { PostRow } from './post-row';

const SHORT_LIST = 3;

interface NeedsYouStripProps {
  /** Soonest first. */
  items: PortalPostItem[];
  /** How many documents wait. They are listed above the calendar. */
  documents: number;
  now: string;
  timeZone: string;
  canAct: boolean;
  startWithAll?: boolean;
  onOpen: (item: PortalPostItem) => void;
  onApproveAll: (shown: PortalPostItem[]) => void;
}

/** "1 post needs you", "2 posts and 1 document need you" */
function needsYouText(posts: number, documents: number): string {
  const parts = [
    posts > 0 && `${posts} ${posts === 1 ? 'post' : 'posts'}`,
    documents > 0 && `${documents} ${documents === 1 ? 'document' : 'documents'}`,
  ].filter(Boolean);
  return `${parts.join(' and ')} ${posts + documents === 1 ? 'needs' : 'need'} you`;
}

export function NeedsYouStrip({
  items,
  documents,
  now,
  timeZone,
  canAct,
  startWithAll = false,
  onOpen,
  onApproveAll,
}: NeedsYouStripProps) {
  const [all, setAll] = useState(startWithAll);

  if (items.length === 0 && documents === 0) {
    return (
      <section className="border-border flex items-center gap-2 rounded-xl border px-4 py-3 text-sm">
        <CircleCheck aria-hidden className="text-success size-4 shrink-0" />
        Nothing needs you right now.
      </section>
    );
  }

  const next = items.find((item) => Date.parse(item.date) > Date.parse(now));
  const late = items.filter((item) => Date.parse(item.date) <= Date.parse(now)).length;
  const shown = all ? items : items.slice(0, SHORT_LIST);

  return (
    <section
      aria-labelledby="needs-you"
      className="border-warning/50 bg-warning/5 rounded-xl border p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="needs-you" className="text-base font-semibold">
            {needsYouText(items.length, documents)}
          </h3>
          <p className="text-muted-foreground mt-0.5 text-sm">
            {next ? `Next one is planned for ${formatDayTime(timeZone, next.date)}.` : ''}
            {late > 0
              ? ` ${late} ${late === 1 ? 'is' : 'are'} past the planned time and will get a new one.`
              : ''}
            {documents > 0
              ? ` Open ${documents === 1 ? 'the document' : 'the documents'} in the list above.`
              : ''}
          </p>
        </div>
        {canAct && shown.length > 1 && (
          <Button onClick={() => onApproveAll(shown)}>Approve all shown ({shown.length})</Button>
        )}
      </div>

      {items.length > 0 && (
        <ul className="divide-border border-border bg-surface mt-3 divide-y rounded-lg border">
          {shown.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => onOpen(item)}
                className="hover:bg-surface-muted focus-visible:outline-primary flex w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2.5 transition focus-visible:outline-2"
              >
                <PostRow item={item} timeZone={timeZone} />
                <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {items.length > SHORT_LIST && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </Button>
      )}
    </section>
  );
}
