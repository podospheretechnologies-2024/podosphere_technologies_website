import { Fragment, type ReactNode } from 'react';
import { dayLabel } from '../../lib/inbox.client';
import { toTimeline } from '../../lib/team-chat.client';

/** Entries of a chat with a line for every new day. */
export function ThreadTimeline<T extends { id: string; createdAt: string }>({
  entries,
  runOf,
  render,
}: {
  entries: T[];
  /** Entries with the same answer in a row are shown as one block. */
  runOf: (entry: T) => string;
  render: (entry: T, startsRun: boolean) => ReactNode;
}) {
  return (
    <ul className="pr-1">
      {toTimeline(entries, runOf).map(({ entry, startsDay, startsRun }) => (
        <Fragment key={entry.id}>
          {startsDay && (
            <li className="mt-4 flex justify-center first:mt-1">
              <span className="bg-surface-muted text-muted-foreground rounded-lg px-3 py-1 text-[11px] font-medium">
                {dayLabel(entry.createdAt, new Date())}
              </span>
            </li>
          )}
          {render(entry, startsRun)}
        </Fragment>
      ))}
    </ul>
  );
}
